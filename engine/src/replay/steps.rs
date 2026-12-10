use std::{
    collections::BTreeMap,
    fmt::Write,
    thread,
    time::{Duration, Instant},
};

use serde::Deserialize;
use serde_json::{Value as Json, json};

use crate::{
    scenario::{Action, Expectation, Prelude, Scenario, Side, Step, TextMatch, Value},
    studio::{StepTools, ToolError},
};

use super::{
    ExpectedResult, Observation, Reason, ReasonCode, Report, StepReport, StepState, actions, luau,
};

#[cfg(test)]
mod tests;

pub(super) const POLL_INTERVAL: Duration = Duration::from_millis(100);
const POLL_RPC_TIMEOUT: Duration = Duration::from_secs(22);

pub(super) fn run(
    tools: &mut impl StepTools,
    scenario: &Scenario,
    report: &mut Report,
    progress: &mut impl FnMut(&StepReport),
) {
    let mut saved = BTreeMap::new();
    let dir = report.report_file.parent().unwrap_or(&report.game);
    for (step, result) in scenario.steps.iter().zip(&mut report.steps) {
        let start = Instant::now();
        let (evidence, reasons) = run_step(
            tools,
            step,
            &scenario.prelude,
            &mut saved,
            |tools, action, saved| {
                actions::run(
                    tools,
                    action,
                    step.timeout,
                    |side| prelude(&scenario.prelude, side).to_owned(),
                    saved,
                    dir,
                    &mut report.screenshots,
                )
            },
        );
        result.state = evidence.state;
        result.note = evidence.note;
        result.wait_for = evidence.wait_for;
        result.expect = evidence.expect;
        result.ms = start.elapsed().as_millis();
        report.reasons.extend(reasons);
        progress(result);
        if result.state != StepState::Passed {
            return;
        }
    }
}

pub(super) fn skipped(step: &Step) -> StepReport {
    let action = step.action.as_ref().map(|action| {
        match action {
            Action::Goto { .. } => "goto",
            Action::Click { .. } => "click",
            Action::Press { .. } => "press",
            Action::Prompt { .. } => "prompt",
            Action::Arrange { .. } => "arrange",
            Action::Screenshot { .. } => "screenshot",
        }
        .to_owned()
    });
    StepReport {
        id: step.id.to_string(),
        action,
        state: StepState::Skipped,
        ms: 0,
        wait_for: Vec::new(),
        expect: Vec::new(),
        note: None,
    }
}

fn prelude(prelude: &Prelude, side: Side) -> &str {
    match side {
        Side::Server => &prelude.server,
        Side::Client => &prelude.client,
    }
}

struct StepEvidence {
    state: StepState,
    note: Option<String>,
    wait_for: Vec<ExpectedResult>,
    expect: Vec<ExpectedResult>,
}

fn run_step<T: StepTools>(
    tools: &mut T,
    step: &Step,
    helpers: &Prelude,
    saved: &mut BTreeMap<String, Value>,
    action: impl FnOnce(&mut T, &Action, &BTreeMap<String, Value>) -> Result<(), ToolError>,
) -> (StepEvidence, Vec<Reason>) {
    let mut reasons = Vec::new();
    let reason = |code, message| Reason::new(code, message).at_step(step.id.as_str());
    if let Some(kind) = &step.action
        && let Err(error) = action(tools, kind, saved)
    {
        let message = error.to_string();
        if matches!(error, ToolError::Tool(_)) {
            reasons.push(reason(ReasonCode::StudioToolFailed, message.clone()));
        }
        reasons.push(reason(ReasonCode::StepDidNotFinish, message.clone()));
        return (
            StepEvidence {
                state: StepState::DidNotFinish,
                note: Some(message),
                wait_for: Vec::new(),
                expect: Vec::new(),
            },
            reasons,
        );
    }
    let wait_started = Instant::now();
    let plan = Plan::new(step, helpers, saved);
    let (poll, wait_for) = plan.await_waits(tools, step.timeout, wait_started);
    let waits_hold = wait_for
        .iter()
        .all(|result| result.observation == Observation::True);
    let expect = if waits_hold {
        plan.expect.iter().map(|check| check.read(&poll)).collect()
    } else {
        Vec::new()
    };
    for error in [
        poll.server.tool_error.as_ref(),
        poll.client.tool_error.as_ref(),
    ]
    .into_iter()
    .flatten()
    {
        reasons.push(reason(ReasonCode::StudioToolFailed, error.clone()));
    }
    let mut pending = BTreeMap::new();
    if waits_hold {
        for (name, access) in &plan.save {
            match poll.get(*access).value() {
                Ok(value) => {
                    pending.insert((*name).to_owned(), value);
                }
                Err(error) => reasons.push(reason(
                    ReasonCode::StepDidNotFinish,
                    format!("Cannot save '{name}'. {error}"),
                )),
            }
        }
    }
    let result_with = |observation| {
        wait_for
            .iter()
            .chain(&expect)
            .find(|result| result.observation == observation)
    };
    let (state, note) = if let Some(result) = result_with(Observation::False) {
        (
            StepState::Failed,
            Some(super::verdict::false_message(result)),
        )
    } else if let Some(result) = result_with(Observation::Error) {
        (
            StepState::DidNotFinish,
            Some(super::verdict::error_message(result)),
        )
    } else if let Some(reason) = reasons.first() {
        (StepState::DidNotFinish, Some(reason.message.clone()))
    } else {
        saved.extend(pending);
        (StepState::Passed, None)
    };
    (
        StepEvidence {
            state,
            note,
            wait_for,
            expect,
        },
        reasons,
    )
}

#[derive(Clone, Copy)]
struct Access {
    side: Side,
    index: usize,
}

enum Read {
    One(Access),
    Pair { server: Access, client: Access },
    Text(Access),
}

struct Check<'a> {
    read: Read,
    expectation: &'a Expectation,
}

#[derive(Default)]
struct Expressions {
    server: Vec<String>,
    client: Vec<String>,
}

impl Expressions {
    fn add(&mut self, side: Side, expr: &str, truthy: bool) -> Access {
        let expressions = match side {
            Side::Server => &mut self.server,
            Side::Client => &mut self.client,
        };
        let index = expressions.len();
        expressions.push(format!(
            "__hephObserve(function() return (\n{expr}\n) end, {truthy})"
        ));
        Access { side, index }
    }

    fn check<'a>(&mut self, expectation: &'a Expectation) -> Check<'a> {
        let read = match expectation {
            Expectation::Text { matcher, at } => {
                let (text, exact) = match matcher {
                    TextMatch::Exact(text) => (text, true),
                    TextMatch::Contains(text) => (text, false),
                };
                let expression = format!(
                    "__hephText({}, {}, {exact})",
                    luau::path(at),
                    luau::quote(text)
                );
                Read::Text(self.add(Side::Client, &expression, false))
            }
            Expectation::Truthy { side, expr } => Read::One(self.add(*side, expr, true)),
            Expectation::Equals { side, expr, .. } => Read::One(self.add(*side, expr, false)),
            Expectation::SidesAgree { server, client } => Read::Pair {
                server: self.add(Side::Server, server, false),
                client: self.add(Side::Client, client, false),
            },
        };
        Check { read, expectation }
    }
}

struct Program {
    code: String,
    count: usize,
}

impl Program {
    fn new(helpers: &str, saved: &str, expressions: Vec<String>, side: Side) -> Self {
        let mut code = String::new();
        if side == Side::Client {
            let _ = writeln!(
                code,
                "{}\n{}",
                include_str!("luau/instances.luau"),
                include_str!("luau/gui.luau")
            );
        }
        let _ = writeln!(
            code,
            "{}\nreturn __hephPoll(function()\n{saved}\n{helpers}\nlocal __hephObserved = {{}}",
            include_str!("luau/poll.luau")
        );
        for (index, expression) in expressions.iter().enumerate() {
            let _ = writeln!(code, "__hephObserved[{}] = {expression}", index + 1);
        }
        code.push_str("\nreturn __hephObserved\nend)");
        Self {
            code,
            count: expressions.len(),
        }
    }

    fn run(&self, tools: &mut impl StepTools, side: Side) -> SidePoll {
        match tools.evaluate(side, &self.code, POLL_RPC_TIMEOUT) {
            Ok(value) => match serde_json::from_str::<WirePoll>(&value) {
                Ok(WirePoll::Observed { observations }) if observations.len() == self.count => {
                    SidePoll {
                        values: observations,
                        tool_error: None,
                    }
                }
                Ok(WirePoll::PreludeError { error }) => SidePoll::error(self.count, error, false),
                _ => SidePoll::error(
                    self.count,
                    "The runtime returned invalid poll observations.".into(),
                    true,
                ),
            },
            Err(error) => SidePoll::error(
                self.count,
                error.to_string(),
                matches!(error, ToolError::Tool(_)),
            ),
        }
    }
}

struct Plan<'a> {
    server: Program,
    client: Program,
    waits: Vec<Check<'a>>,
    expect: Vec<Check<'a>>,
    save: Vec<(&'a str, Access)>,
}

impl<'a> Plan<'a> {
    fn new(step: &'a Step, prelude: &Prelude, saved: &BTreeMap<String, Value>) -> Self {
        let mut expressions = Expressions::default();
        let waits = step
            .wait_for
            .iter()
            .map(|entry| expressions.check(entry))
            .collect();
        let expect = step
            .expect
            .iter()
            .map(|entry| expressions.check(entry))
            .collect();
        let save = step
            .save
            .iter()
            .map(|save| {
                (
                    save.name.as_str(),
                    expressions.add(save.side, &save.expr, false),
                )
            })
            .collect();
        let saved = luau::saved(saved);
        Self {
            server: Program::new(&prelude.server, &saved, expressions.server, Side::Server),
            client: Program::new(&prelude.client, &saved, expressions.client, Side::Client),
            waits,
            expect,
            save,
        }
    }

    fn await_waits(
        &self,
        tools: &mut impl StepTools,
        timeout: Duration,
        start: Instant,
    ) -> (Poll, Vec<ExpectedResult>) {
        loop {
            let poll_start = Instant::now();
            let poll = Poll {
                server: self.server.run(tools, Side::Server),
                client: self.client.run(tools, Side::Client),
            };
            let waits: Vec<_> = self.waits.iter().map(|check| check.read(&poll)).collect();
            if waits
                .iter()
                .all(|result| result.observation == Observation::True)
            {
                return (poll, waits);
            }
            let until_next = POLL_INTERVAL.saturating_sub(poll_start.elapsed());
            thread::sleep(until_next.min(timeout.saturating_sub(start.elapsed())));
            if start.elapsed() >= timeout {
                return (poll, waits);
            }
        }
    }
}

#[derive(Deserialize)]
#[serde(untagged)]
enum WirePoll {
    Observed { observations: Vec<Evaluated> },
    PreludeError { error: String },
}

#[derive(Clone, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
enum Evaluated {
    Value {
        value: Json,
    },
    Truthy {
        value: Json,
    },
    Falsy {
        #[serde(default)]
        value: Json,
    },
    Error {
        message: String,
    },
}

impl Evaluated {
    fn value(&self) -> Result<Value, String> {
        match self {
            Self::Value { value } => {
                Value::try_from(value.clone()).map_err(|error| error.to_string())
            }
            Self::Error { message } => Err(message.clone()),
            _ => Err("Expected a comparable value.".into()),
        }
    }
}

struct SidePoll {
    values: Vec<Evaluated>,
    tool_error: Option<String>,
}

impl SidePoll {
    fn error(count: usize, message: String, tool_error: bool) -> Self {
        Self {
            values: vec![
                Evaluated::Error {
                    message: message.clone()
                };
                count
            ],
            tool_error: tool_error.then_some(message),
        }
    }
}

struct Poll {
    server: SidePoll,
    client: SidePoll,
}

impl Poll {
    fn get(&self, access: Access) -> &Evaluated {
        let side = match access.side {
            Side::Server => &self.server,
            Side::Client => &self.client,
        };
        &side.values[access.index]
    }
}

impl Check<'_> {
    fn read(&self, poll: &Poll) -> ExpectedResult {
        let side = |side: Side| {
            if side == Side::Server {
                "server"
            } else {
                "client"
            }
        };
        let (expression, expected) = match self.expectation {
            Expectation::Text { matcher, at } => match matcher {
                TextMatch::Exact(text) => (format!("text at {at}"), json!(text)),
                TextMatch::Contains(text) => {
                    (format!("text at {at} contains {text:?}"), json!(text))
                }
            },
            Expectation::Truthy { side: peer, expr } => {
                (format!("{}: {expr}", side(*peer)), json!("truthy"))
            }
            Expectation::Equals {
                side: peer,
                expr,
                value,
            } => (format!("{}: {expr}", side(*peer)), luau::json(value)),
            Expectation::SidesAgree { server, client } => (
                format!("server: {server}; client: {client}"),
                json!("equal values"),
            ),
        };
        let assessed = match self.read {
            Read::One(access) => match poll.get(access) {
                Evaluated::Truthy { value } => Ok((true, value.clone())),
                Evaluated::Falsy { value } => Ok((false, value.clone())),
                Evaluated::Error { message } => Err(message.clone()),
                value @ Evaluated::Value { .. } => value.value().map(|observed| {
                    let matches = matches!(self.expectation, Expectation::Equals { value, .. } if *value == observed);
                    (matches, luau::json(&observed))
                }),
            },
            Read::Pair { server, client } => {
                let server = poll.get(server).value();
                let client = poll.get(client).value();
                match (server, client) {
                    (Ok(server), Ok(client)) => Ok((
                        server == client, json!({"server": luau::json(&server), "client": luau::json(&client)}),
                    )),
                    (Err(server), Err(client)) => Err(format!("Server: {server}. Client: {client}")),
                    (Err(error), _) => Err(format!("Server: {error}")),
                    (_, Err(error)) => Err(format!("Client: {error}")),
                }
            }
            Read::Text(access) => poll.get(access).value().and_then(|value| {
                let value = luau::json(&value);
                value["matched"].as_bool().map(|matched| (matched, value["texts"].clone()))
                    .ok_or_else(|| "The client returned an invalid text observation.".into())
            }),
        };
        let (observation, observed, error) = match assessed {
            Ok((true, observed)) => (Observation::True, observed, None),
            Ok((false, observed)) => (Observation::False, observed, None),
            Err(error) => (Observation::Error, Json::Null, Some(error)),
        };
        ExpectedResult {
            expression,
            expected,
            observation,
            observed,
            error,
        }
    }
}
