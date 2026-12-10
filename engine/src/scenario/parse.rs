use std::{collections::HashSet, time::Duration};

use toml::{Table, Value as Toml};

use super::{
    Action, Expectation, InstancePath, Prelude, Save, Scenario, ScenarioError, Side, Step, StepId,
    TextMatch, value,
};

const DEFAULT_TIMEOUT: Duration = Duration::from_secs(10);
const DEFAULT_HOLD: Duration = Duration::from_millis(100);
const DEFAULT_OFFSET: [f64; 3] = [0.0, 3.0, 0.0];
const ACTION_KEYS: &[&str] = &["goto", "click", "press", "prompt", "arrange", "screenshot"];

pub(super) fn scenario(name: &str, text: &str) -> Result<Scenario, ScenarioError> {
    let root: Table = toml::from_str(text).map_err(|error| {
        let start = error.span().map_or(0, |span| span.start);
        let line = text
            .as_bytes()
            .iter()
            .take(start)
            .filter(|&&byte| byte == b'\n')
            .count()
            + 1;
        ScenarioError::single(format!(
            "TOML syntax error on line {line}. {}",
            error.message()
        ))
    })?;

    let mut validator = Validator::default();
    validator.unknown_keys(
        &root,
        "scenario",
        &["format", "summary", "settings", "luau", "step"],
    );
    if let Some(raw) = validator.required(&root, "format", "scenario")
        && raw.as_integer() != Some(1)
    {
        validator.problem("format", "must be the integer 1");
    }
    let summary = validator
        .required(&root, "summary", "scenario")
        .and_then(|raw| {
            let summary = validator.string(raw, "summary")?;
            if summary.trim().is_empty()
                || summary.contains(['\n', '\r', '\u{0085}', '\u{2028}', '\u{2029}'])
            {
                validator.problem("summary", "must be one non-empty line");
                return None;
            }
            Some(summary.to_owned())
        });
    if let Some(raw) = root.get("settings") {
        validator.settings(raw);
    }
    let prelude = root
        .get("luau")
        .map_or_else(Prelude::default, |raw| validator.prelude(raw));
    let mut seen = HashSet::new();
    let steps = validator
        .required(&root, "step", "scenario")
        .and_then(|raw| validator.array(raw, "step"))
        .into_iter()
        .flatten()
        .enumerate()
        .filter_map(|(index, raw)| validator.step(raw, index + 1, &mut seen))
        .collect();

    if let Some(summary) = summary
        && validator.problems.is_empty()
    {
        return Ok(Scenario {
            name: name.to_owned(),
            summary,
            prelude,
            steps,
        });
    }
    Err(ScenarioError {
        problems: validator.problems,
    })
}

#[derive(Default)]
struct Validator {
    problems: Vec<String>,
}

impl Validator {
    fn problem(&mut self, at: &str, message: &str) {
        self.problems.push(format!("{at} {message}."));
    }

    fn unknown_keys(&mut self, table: &Table, at: &str, allowed: &[&str]) {
        for key in table.keys().filter(|key| !allowed.contains(&key.as_str())) {
            self.problems
                .push(format!("Remove unknown key '{key}' from {at}."));
        }
    }

    fn required<'a>(&mut self, table: &'a Table, key: &str, at: &str) -> Option<&'a Toml> {
        table.get(key).or_else(|| {
            self.problems
                .push(format!("Add the required key '{key}' to {at}."));
            None
        })
    }

    fn table<'a>(&mut self, raw: &'a Toml, at: &str) -> Option<&'a Table> {
        raw.as_table()
            .filter(|table| !table.is_empty())
            .or_else(|| {
                self.problem(at, "must be a non-empty table");
                None
            })
    }

    fn array<'a>(&mut self, raw: &'a Toml, at: &str) -> Option<&'a [Toml]> {
        raw.as_array()
            .filter(|array| !array.is_empty())
            .map(Vec::as_slice)
            .or_else(|| {
                self.problem(at, "must be a non-empty array");
                None
            })
    }

    fn string<'a>(&mut self, raw: &'a Toml, at: &str) -> Option<&'a str> {
        raw.as_str().or_else(|| {
            self.problem(at, "must be a string");
            None
        })
    }

    fn code(&mut self, raw: &Toml, at: &str) -> Option<String> {
        let code = self.string(raw, at)?;
        if code.trim().is_empty() {
            self.problem(at, "must contain Luau code");
            return None;
        }
        Some(code.to_owned())
    }

    fn duration(&mut self, raw: &Toml, at: &str) -> Option<Duration> {
        let duration = number(raw).and_then(|seconds| Duration::try_from_secs_f64(seconds).ok());
        match duration {
            Some(duration) if !duration.is_zero() => Some(duration),
            _ => {
                self.problem(
                    at,
                    "must be a finite number of seconds above zero that fits a Duration",
                );
                None
            }
        }
    }

    fn slug(&mut self, raw: &Toml, at: &str) -> Option<String> {
        let slug = self.string(raw, at)?;
        if slug.split('-').any(|part| {
            part.is_empty()
                || !part
                    .bytes()
                    .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit())
        }) {
            self.problem(at, "must contain groups of lowercase ASCII letters or digits separated by single hyphens");
            return None;
        }
        Some(slug.to_owned())
    }

    fn path(&mut self, raw: &Toml, at: &str) -> Option<InstancePath> {
        let text = self.string(raw, at)?;
        let mut names = text.split('.');
        let first = names.next()?;
        if std::iter::once(first)
            .chain(names.clone())
            .any(|name| name.is_empty() || name.trim() != name)
        {
            self.problem(at, "must be a dot-separated instance path with non-empty names and no surrounding whitespace on any name");
            return None;
        }
        Some(InstancePath {
            first: first.to_owned(),
            rest: names.map(str::to_owned).collect(),
        })
    }

    fn settings(&mut self, raw: &Toml) {
        let Some(table) = self.table(raw, "settings") else {
            return;
        };
        self.unknown_keys(table, "settings", &["players", "device"]);
        if let Some(players) = table.get("players")
            && players.as_integer() != Some(1)
        {
            self.problem(
                "settings.players",
                "must be the integer 1 because the engine does not support other values yet",
            );
        }
        if table.contains_key("device") {
            self.problem(
                "settings.device",
                "must be removed because the engine does not support it yet",
            );
        }
    }

    fn prelude(&mut self, raw: &Toml) -> Prelude {
        let Some(table) = self.table(raw, "luau") else {
            return Prelude::default();
        };
        self.unknown_keys(table, "luau", &["server", "client"]);
        let server = table
            .get("server")
            .and_then(|raw| self.code(raw, "luau.server"))
            .unwrap_or_default();
        let client = table
            .get("client")
            .and_then(|raw| self.code(raw, "luau.client"))
            .unwrap_or_default();
        Prelude { server, client }
    }

    fn step(&mut self, raw: &Toml, position: usize, seen: &mut HashSet<String>) -> Option<Step> {
        let position = format!("step {position}");
        let table = self.table(raw, &position)?;
        let id = self
            .required(table, "id", &position)
            .and_then(|raw| self.slug(raw, &format!("{position}.id")));
        let id = id.filter(|id| {
            if seen.insert(id.clone()) {
                return true;
            }
            self.problem(
                &format!("{position}.id"),
                &format!("duplicates step id '{id}'. Choose a unique id"),
            );
            false
        });
        let at = id.as_ref().map_or(position, |id| format!("step '{id}'"));
        let mut allowed = vec!["id", "wait_for", "expect", "save", "timeout"];
        allowed.extend(ACTION_KEYS);
        self.unknown_keys(table, &at, &allowed);

        let timeout = table.get("timeout").map_or(Some(DEFAULT_TIMEOUT), |raw| {
            self.duration(raw, &format!("{at}.timeout"))
        });
        let actions: Vec<_> = ACTION_KEYS
            .iter()
            .filter(|&&key| table.contains_key(key))
            .copied()
            .collect();
        if actions.len() > 1 {
            self.problem(
                &at,
                &format!(
                    "must have at most one action key. Choose one of {}",
                    actions.join(", ")
                ),
            );
        }
        if actions.is_empty()
            && ["wait_for", "expect", "save"]
                .iter()
                .all(|key| !table.contains_key(*key))
        {
            self.problem(
                &at,
                "must have an action or an entry in wait_for, expect, or save",
            );
        }
        let mut action = None;
        for key in actions {
            if let Some(raw) = table.get(key) {
                action = self
                    .action(raw, key, &format!("{at}.{key}"), timeout)
                    .or(action);
            }
        }
        let wait_for = self.expectations(table.get("wait_for"), &format!("{at}.wait_for"), true);
        let expect = self.expectations(table.get("expect"), &format!("{at}.expect"), false);
        let save = table
            .get("save")
            .map_or_else(Vec::new, |raw| self.saves(raw, &format!("{at}.save")));
        Some(Step {
            id: StepId(id?),
            action,
            wait_for,
            expect,
            save,
            timeout: timeout?,
        })
    }

    fn action(
        &mut self,
        raw: &Toml,
        key: &str,
        at: &str,
        timeout: Option<Duration>,
    ) -> Option<Action> {
        match key {
            "goto" => self.goto(raw, at),
            "click" => self.path(raw, at).map(|element| Action::Click { element }),
            "press" => self.press(raw, at, timeout),
            "prompt" => self.path(raw, at).map(|prompt| Action::Prompt { prompt }),
            "arrange" => self
                .side_code(raw, at)
                .map(|(side, luau)| Action::Arrange { side, luau }),
            "screenshot" => self.slug(raw, at).map(|name| Action::Screenshot { name }),
            _ => None,
        }
    }

    fn goto(&mut self, raw: &Toml, at: &str) -> Option<Action> {
        let table = self.table(raw, at)?;
        self.unknown_keys(table, at, &["to", "offset"]);
        let to = self
            .required(table, "to", at)
            .and_then(|raw| self.path(raw, &format!("{at}.to")));
        let offset = table.get("offset").map_or(Some(DEFAULT_OFFSET), |raw| {
            let offset = raw.as_array().and_then(|items| {
                let [x, y, z] = items.as_slice() else {
                    return None;
                };
                Some([number(x)?, number(y)?, number(z)?])
            });
            if offset.is_none() {
                self.problem(
                    &format!("{at}.offset"),
                    "must be an array of three finite numbers",
                );
            }
            offset
        });
        Some(Action::Goto {
            to: to?,
            offset: offset?,
        })
    }

    fn press(&mut self, raw: &Toml, at: &str, timeout: Option<Duration>) -> Option<Action> {
        let hold_at = format!("{at}.hold");
        let (key, hold) = if raw.is_str() {
            (self.press_key(raw, at), Some(DEFAULT_HOLD))
        } else if raw.is_table() {
            let table = self.table(raw, at)?;
            self.unknown_keys(table, at, &["key", "hold"]);
            let key = self
                .required(table, "key", at)
                .and_then(|raw| self.press_key(raw, &format!("{at}.key")));
            let hold = table
                .get("hold")
                .map_or(Some(DEFAULT_HOLD), |raw| self.duration(raw, &hold_at));
            (key, hold)
        } else {
            self.problem(
                at,
                "must be a key string or a table with a key and optional hold",
            );
            return None;
        };
        let hold = hold?;
        if timeout.is_some_and(|timeout| hold >= timeout) {
            self.problem(&hold_at, "must be shorter than the step timeout");
            return None;
        }
        Some(Action::Press { key: key?, hold })
    }

    fn press_key(&mut self, raw: &Toml, at: &str) -> Option<String> {
        let key = self.string(raw, at)?;
        if key.is_empty() || !key.bytes().all(|byte| byte.is_ascii_alphanumeric()) {
            self.problem(
                at,
                "must be a non-empty key name with only ASCII letters and digits",
            );
            return None;
        }
        Some(key.to_owned())
    }

    fn side_code(&mut self, raw: &Toml, at: &str) -> Option<(Side, String)> {
        let table = self.table(raw, at)?;
        self.unknown_keys(table, at, &["server", "client"]);
        let server = table.get("server");
        let client = table.get("client");
        let server_code = server.and_then(|raw| self.code(raw, &format!("{at}.server")));
        let client_code = client.and_then(|raw| self.code(raw, &format!("{at}.client")));
        match (server, client) {
            (Some(_), None) => Some((Side::Server, server_code?)),
            (None, Some(_)) => Some((Side::Client, client_code?)),
            _ => {
                self.problem(at, "must have exactly one of the keys 'server' or 'client'");
                None
            }
        }
    }

    fn expectations(&mut self, raw: Option<&Toml>, at: &str, waiting: bool) -> Vec<Expectation> {
        raw.and_then(|raw| self.array(raw, at))
            .into_iter()
            .flatten()
            .enumerate()
            .filter_map(|(index, raw)| {
                self.expectation(raw, &format!("{at}[{}]", index + 1), waiting)
            })
            .collect()
    }

    fn expectation(&mut self, raw: &Toml, at: &str, waiting: bool) -> Option<Expectation> {
        let table = self.table(raw, at)?;
        self.unknown_keys(
            table,
            at,
            &["text", "text_contains", "at", "server", "client", "equals"],
        );
        let text = table.get("text");
        let contains = table.get("text_contains");
        let path = table.get("at");
        let server = table.get("server");
        let client = table.get("client");
        let equals = table.get("equals");

        let exact = text.and_then(|raw| self.string(raw, &format!("{at}.text")));
        let substring = contains.and_then(|raw| self.string(raw, &format!("{at}.text_contains")));
        let path_value = path.map_or_else(
            || {
                Some(InstancePath {
                    first: "PlayerGui".to_owned(),
                    rest: Vec::new(),
                })
            },
            |raw| self.path(raw, &format!("{at}.at")),
        );
        let server_expr = server.and_then(|raw| self.code(raw, &format!("{at}.server")));
        let client_expr = client.and_then(|raw| self.code(raw, &format!("{at}.client")));
        let value = equals
            .and_then(|raw| value::from_toml(raw, &format!("{at}.equals"), &mut self.problems));

        match (text, contains, path, server, client, equals) {
            (Some(_), None, _, None, None, None) => Some(Expectation::Text {
                matcher: TextMatch::Exact(exact?.to_owned()),
                at: path_value?,
            }),
            (None, Some(_), _, None, None, None) => Some(Expectation::Text {
                matcher: TextMatch::Contains(substring?.to_owned()),
                at: path_value?,
            }),
            (None, None, None, Some(_), None, None) => Some(Expectation::Truthy {
                side: Side::Server,
                expr: server_expr?,
            }),
            (None, None, None, None, Some(_), None) => Some(Expectation::Truthy {
                side: Side::Client,
                expr: client_expr?,
            }),
            (None, None, None, Some(_), None, Some(_)) => Some(Expectation::Equals {
                side: Side::Server,
                expr: server_expr?,
                value: value?,
            }),
            (None, None, None, None, Some(_), Some(_)) => Some(Expectation::Equals {
                side: Side::Client,
                expr: client_expr?,
                value: value?,
            }),
            (None, None, None, Some(_), Some(_), None) if waiting => {
                Some(Expectation::SidesAgree {
                    server: server_expr?,
                    client: client_expr?,
                })
            }
            (None, None, None, Some(_), Some(_), None) => {
                self.problem(at, "can compare 'server' and 'client' only in wait_for");
                None
            }
            (_, _, _, Some(_), Some(_), Some(_)) => {
                self.problem(
                    at,
                    "must omit 'equals' when comparing 'server' and 'client'",
                );
                None
            }
            _ => {
                self.problem(at, "must use 'text' or 'text_contains' with optional 'at', or a 'server' or 'client' expression with optional 'equals'");
                None
            }
        }
    }

    fn saves(&mut self, raw: &Toml, at: &str) -> Vec<Save> {
        self.table(raw, at)
            .into_iter()
            .flatten()
            .filter_map(|(name, raw)| {
                let at = format!("{at}.{name}");
                let valid_name = is_luau_identifier(name);
                if !valid_name {
                    self.problem(&at, "must use a valid Luau identifier as its save name");
                }
                let (side, expr) = self.side_code(raw, &at)?;
                valid_name.then(|| Save {
                    name: name.clone(),
                    side,
                    expr,
                })
            })
            .collect()
    }
}

fn number(raw: &Toml) -> Option<f64> {
    match raw {
        Toml::Integer(value) => Some(*value as f64),
        Toml::Float(value) if value.is_finite() => Some(*value),
        _ => None,
    }
}

fn is_luau_identifier(name: &str) -> bool {
    let mut bytes = name.bytes();
    bytes
        .next()
        .is_some_and(|byte| byte == b'_' || byte.is_ascii_alphabetic())
        && bytes.all(|byte| byte == b'_' || byte.is_ascii_alphanumeric())
        && !matches!(
            name,
            "and"
                | "break"
                | "do"
                | "else"
                | "elseif"
                | "end"
                | "false"
                | "for"
                | "function"
                | "if"
                | "in"
                | "local"
                | "nil"
                | "not"
                | "or"
                | "repeat"
                | "return"
                | "then"
                | "true"
                | "until"
                | "while"
        )
}
