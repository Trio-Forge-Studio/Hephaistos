use std::time::Duration;

use serde_json::json;

use super::{Action, Expectation, Scenario, Side, TextMatch, Value};

const HEADER: &str = "format = 1\nsummary = 'The player joins.'\n";
const STEP: &str = "[[step]]\nid = 'join'\n";
const ACTION: &str = "screenshot = 'join'\n";

#[test]
fn rejects_invalid_documents() {
    let cases = [
        ("summary = 'Valid.'\n", "required key 'format'"),
        ("format = 1\n", "required key 'summary'"),
        (HEADER, "required key 'step'"),
        ("format = 2", "format must be the integer 1"),
        ("format = 1.0", "format must be the integer 1"),
        ("summary = false", "summary must be a string"),
        ("summary = ''", "summary must be one non-empty line"),
        ("summary = '  '", "summary must be one non-empty line"),
        (
            r#"summary = "Two\nlines.""#,
            "summary must be one non-empty line",
        ),
    ];
    for (text, problem) in cases {
        rejects(text, problem);
    }

    let cases = [
        ("unknown = 1", "unknown key 'unknown' from scenario"),
        ("step = []", "step must be a non-empty array"),
        ("step = {}", "step must be a non-empty array"),
        ("step = [{}]", "step 1 must be a non-empty table"),
        ("step = [true]", "step 1 must be a non-empty table"),
        ("settings = []", "settings must be a non-empty table"),
        ("settings = {}", "settings must be a non-empty table"),
        (
            "settings = { players = 2 }",
            "engine does not support other values yet",
        ),
        (
            "settings = { players = 1.0 }",
            "settings.players must be the integer 1",
        ),
        (
            "settings = { players = '1' }",
            "settings.players must be the integer 1",
        ),
        (
            "settings = { device = 'phone' }",
            "engine does not support it yet",
        ),
        (
            "settings = { device = false }",
            "settings.device must be removed",
        ),
        (
            "settings = { mode = 'edit' }",
            "unknown key 'mode' from settings",
        ),
        ("luau = []", "luau must be a non-empty table"),
        ("luau = {}", "luau must be a non-empty table"),
        (
            "luau = { shared = 'true' }",
            "unknown key 'shared' from luau",
        ),
        (
            "luau = { server = ' ' }",
            "luau.server must contain Luau code",
        ),
        ("luau = { client = false }", "luau.client must be a string"),
    ];
    for (text, problem) in cases {
        rejects(&format!("{HEADER}{text}"), problem);
    }
}

#[test]
fn rejects_invalid_steps_and_actions() {
    let cases = [
        ("screenshot = 'join'", "required key 'id' to step 1"),
        ("id = false", "step 1.id must be a string"),
        ("id = 'Join'", "step 1.id must contain groups"),
        ("id = ''", "step 1.id must contain groups"),
        ("id = 'join--twice'", "step 1.id must contain groups"),
        ("id = 'join-'", "step 1.id must contain groups"),
        ("id = '-join'", "step 1.id must contain groups"),
    ];
    for (text, problem) in cases {
        rejects(&format!("{HEADER}[[step]]\n{text}"), problem);
    }
    rejects(
        &format!("{HEADER}{STEP}{ACTION}{STEP}{ACTION}"),
        "step 2.id duplicates step id 'join'",
    );

    let cases = [
        ("typo = true", "unknown key 'typo' from step 'join'"),
        (
            "",
            "must have an action or an entry in wait_for, expect, or save",
        ),
        (
            "click = 'PlayerGui'\nprompt = 'Workspace.Buy'",
            "Choose one of click, prompt",
        ),
        ("screenshot = 'bad_name'", "screenshot must contain groups"),
        ("screenshot = false", "screenshot must be a string"),
        ("click = ''", "click must be a dot-separated instance path"),
        ("click = 1", "click must be a string"),
        (
            "click = '.PlayerGui'",
            "click must be a dot-separated instance path",
        ),
        (
            "click = 'PlayerGui.'",
            "click must be a dot-separated instance path",
        ),
        (
            "click = 'PlayerGui..Lock'",
            "click must be a dot-separated instance path",
        ),
        (
            "click = 'PlayerGui.Lock '",
            "click must be a dot-separated instance path",
        ),
        (
            "prompt = 'Workspace. Buy'",
            "prompt must be a dot-separated instance path",
        ),
        ("goto = 'Workspace'", "goto must be a non-empty table"),
        ("goto = {}", "goto must be a non-empty table"),
        (
            "goto = { offset = [1, 2, 3] }",
            "required key 'to' to step 'join'.goto",
        ),
        (
            "goto = { to = 'Workspace', x = 1 }",
            "unknown key 'x' from step 'join'.goto",
        ),
        (
            "goto = { to = 'Workspace..Nest' }",
            "goto.to must be a dot-separated instance path",
        ),
        (
            "goto = { to = 'Workspace', offset = [1, 2] }",
            "goto.offset must be an array of three finite numbers",
        ),
        (
            "goto = { to = 'Workspace', offset = [1, 2, 3, 4] }",
            "goto.offset must be an array of three finite numbers",
        ),
        (
            "goto = { to = 'Workspace', offset = [1, '2', 3] }",
            "goto.offset must be an array of three finite numbers",
        ),
        (
            "goto = { to = 'Workspace', offset = [1, nan, 3] }",
            "goto.offset must be an array of three finite numbers",
        ),
        ("press = true", "press must be a key string or a table"),
        ("press = ''", "press must be a non-empty key name"),
        ("press = 'Left Shift'", "press must be a non-empty key name"),
        (
            "press = { key = 'Alt_1' }",
            "press.key must be a non-empty key name",
        ),
        ("press = {}", "press must be a non-empty table"),
        (
            "press = { hold = 1 }",
            "required key 'key' to step 'join'.press",
        ),
        (
            "press = { key = 'E', wait = 1 }",
            "unknown key 'wait' from step 'join'.press",
        ),
        (
            "press = { key = 'E', hold = 0 }",
            "press.hold must be a finite number of seconds above zero",
        ),
        (
            "press = { key = 'E', hold = -1 }",
            "press.hold must be a finite number of seconds above zero",
        ),
        (
            "press = { key = 'E', hold = inf }",
            "press.hold must be a finite number of seconds above zero",
        ),
        (
            "press = { key = 'E', hold = 11 }",
            "press.hold must be shorter than the step timeout",
        ),
        (
            "press = 'E'\ntimeout = 0.1",
            "press.hold must be shorter than the step timeout",
        ),
        ("arrange = 'true'", "arrange must be a non-empty table"),
        ("arrange = {}", "arrange must be a non-empty table"),
        (
            "arrange = { server = 'do end', extra = true }",
            "unknown key 'extra' from step 'join'.arrange",
        ),
        (
            "arrange = { server = 'do end', client = 'do end' }",
            "arrange must have exactly one",
        ),
        (
            "arrange = { client = ' ' }",
            "arrange.client must contain Luau code",
        ),
    ];
    for (text, problem) in cases {
        rejects(&format!("{HEADER}{STEP}{text}"), problem);
    }

    for timeout in ["0", "-1", "inf", "-inf", "nan", "'10'", "1e30", "1e-12"] {
        rejects(
            &format!("{HEADER}{STEP}{ACTION}timeout = {timeout}"),
            "step 'join'.timeout must be a finite number of seconds above zero",
        );
    }
}

#[test]
fn rejects_invalid_expectations_and_saves() {
    let cases = [
        ("wait_for = []", "wait_for must be a non-empty array"),
        ("expect = []", "expect must be a non-empty array"),
        (
            "expect = { server = 'true' }",
            "expect must be a non-empty array",
        ),
        ("expect = ['true']", "expect[1] must be a non-empty table"),
        ("expect = [{}]", "expect[1] must be a non-empty table"),
        (
            "expect = [{ server = 'true', actual = true }]",
            "unknown key 'actual' from step 'join'.expect[1]",
        ),
        ("expect = [{ text = 1 }]", "expect[1].text must be a string"),
        (
            "expect = [{ text_contains = false }]",
            "expect[1].text_contains must be a string",
        ),
        (
            "expect = [{ text = 'A', at = 'PlayerGui..Coins' }]",
            "expect[1].at must be a dot-separated instance path",
        ),
        (
            "expect = [{ text = 'A', text_contains = 'B' }]",
            "expect[1] must use 'text' or 'text_contains'",
        ),
        (
            "expect = [{ text = 'A', server = 'true' }]",
            "expect[1] must use 'text' or 'text_contains'",
        ),
        (
            "expect = [{ server = 'true', at = 'PlayerGui' }]",
            "expect[1] must use 'text' or 'text_contains'",
        ),
        (
            "expect = [{ text = 'A', equals = true }]",
            "expect[1] must use 'text' or 'text_contains'",
        ),
        (
            "expect = [{ at = 'PlayerGui' }]",
            "expect[1] must use 'text' or 'text_contains'",
        ),
        (
            "expect = [{ equals = true }]",
            "expect[1] must use 'text' or 'text_contains'",
        ),
        (
            "expect = [{ server = 'true', client = 'true' }]",
            "expect[1] can compare 'server' and 'client' only in wait_for",
        ),
        (
            "wait_for = [{ server = 'true', client = 'true', equals = true }]",
            "wait_for[1] must omit 'equals'",
        ),
        (
            "wait_for = [{ server = ' ' }]",
            "wait_for[1].server must contain Luau code",
        ),
        (
            "wait_for = [{ client = 123 }]",
            "wait_for[1].client must be a string",
        ),
        (
            "expect = [{ server = 'now', equals = 2026-12-10 }]",
            "expect[1].equals cannot be a date or time",
        ),
        (
            "expect = [{ server = 'wallet', equals = { coins = inf } }]",
            r#"expect[1].equals["coins"] must be a finite number"#,
        ),
        (
            "expect = [{ server = 'wallet', equals = 9007199254740993 }]",
            "expect[1].equals must be an integer between -2^53 and 2^53",
        ),
        (
            "expect = [{ server = 'wallet', equals = [-9007199254740993] }]",
            "expect[1].equals[1] must be an integer between -2^53 and 2^53",
        ),
        (
            "expect = [{ client = 'value', equals = {} }]",
            "expect[1].equals cannot be an empty array or table",
        ),
        (
            "expect = [{ client = 'value', equals = [[]] }]",
            "expect[1].equals[1] cannot be an empty array or table",
        ),
        ("save = []", "save must be a non-empty table"),
        ("save = {}", "save must be a non-empty table"),
        (
            "save = { wallet = 'value' }",
            "save.wallet must be a non-empty table",
        ),
        (
            "save = { wallet = {} }",
            "save.wallet must be a non-empty table",
        ),
        (
            "save = { 1wallet = { server = 'value' } }",
            "save.1wallet must use a valid Luau identifier",
        ),
        (
            "save = { bad-name = { server = 'value' } }",
            "save.bad-name must use a valid Luau identifier",
        ),
        (
            "save = { end = { server = 'value' } }",
            "save.end must use a valid Luau identifier",
        ),
        (
            "save = { wallet = { server = 'value', client = 'value' } }",
            "save.wallet must have exactly one",
        ),
        (
            "save = { wallet = { shared = 'value' } }",
            "unknown key 'shared' from step 'join'.save.wallet",
        ),
        (
            "save = { wallet = { client = ' ' } }",
            "save.wallet.client must contain Luau code",
        ),
    ];
    for (text, problem) in cases {
        rejects(&format!("{HEADER}{STEP}{text}"), problem);
    }
}

#[test]
fn reports_independent_problems_in_one_pass() {
    let text = format!(
        "{HEADER}{STEP}\
         click = 'PlayerGui..Coins'\n\
         goto = {{ to = 'Workspace', extra = 1 }}\n\
         wait_for = [{{ server = ' ', equals = [inf, 2026-12-10] }}]\n\
         [[step]]\n\
         id = 'Bad-id'\n\
         timeout = 0\n"
    );
    let error = Scenario::parse("test", &text).unwrap_err();
    let problems = error.problems();
    let expected = [
        "at most one action key",
        "unknown key 'extra' from step 'join'.goto",
        "step 'join'.click must be a dot-separated instance path",
        "step 'join'.wait_for[1].server must contain Luau code",
        "step 'join'.wait_for[1].equals[1] must be a finite number",
        "step 'join'.wait_for[1].equals[2] cannot be a date or time",
        "step 2.id must contain groups",
        "step 2.timeout must be a finite number of seconds above zero",
        "step 2 must have an action or an entry in wait_for, expect, or save",
    ];
    assert_eq!(problems.len(), expected.len(), "{error}");
    for expected in expected {
        assert!(
            problems.iter().any(|problem| problem.contains(expected)),
            "missing {expected} in {error}"
        );
    }
}

#[test]
fn syntax_errors_report_one_problem_with_its_line() {
    let error = Scenario::parse("broken", &format!("{HEADER}step = @")).unwrap_err();
    assert_eq!(error.problems().len(), 1);
    assert!(
        error.problems()[0].contains("TOML syntax error on line 3"),
        "{error}"
    );
}

#[test]
fn rejects_toml_1_1_syntax() {
    rejects(
        &format!("{HEADER}{STEP}press = {{ key = 'E', }}"),
        "TOML syntax error on line 5",
    );
}

#[test]
fn applies_defaults_and_preserves_input_order() {
    let text = format!(
        "{HEADER}settings = {{ players = 1 }}\n{STEP}\
         goto = {{ to = 'Workspace.Nest Gate.Center' }}\n\
         expect = [{{ text = 'Ready' }}, {{ client = 'coins', equals = 42 }}]\n\
         save = {{ z = {{ client = ' coins ' }}, _a2 = {{ server = 'score' }} }}\n\
         [[step]]\n\
         id = 'press-2'\n\
         press = 'ButtonA'\n\
         save = {{ z = {{ server = 'score' }} }}\n\
         [[step]]\n\
         id = 'press-3'\n\
         press = {{ key = 'F1', hold = 0.5 }}\n"
    );
    let scenario = Scenario::parse("sample", &text).unwrap();
    assert_eq!(scenario.name, "sample");
    assert_eq!(scenario.summary, "The player joins.");
    assert!(scenario.prelude.server.is_empty());
    assert!(scenario.prelude.client.is_empty());
    let first = &scenario.steps[0];
    assert_eq!(first.id.to_string(), "join");
    assert_eq!(first.timeout, Duration::from_secs(10));
    let Some(Action::Goto { to, offset }) = &first.action else {
        panic!("expected goto")
    };
    assert_eq!(*offset, [0.0, 3.0, 0.0]);
    assert_eq!(to.first(), "Workspace");
    assert_eq!(to.rest(), ["Nest Gate", "Center"]);
    assert_eq!(to.to_string(), "Workspace.Nest Gate.Center");
    let Expectation::Text { matcher, at } = &first.expect[0] else {
        panic!("expected text")
    };
    assert_eq!(*matcher, TextMatch::Exact("Ready".to_owned()));
    assert_eq!(at.to_string(), "PlayerGui");
    assert_eq!(
        first.expect[1],
        Expectation::Equals {
            side: Side::Client,
            expr: "coins".to_owned(),
            value: Value::Number(42.0)
        }
    );
    let saves: Vec<_> = first
        .save
        .iter()
        .map(|save| (save.name.as_str(), save.side, save.expr.as_str()))
        .collect();
    assert_eq!(
        saves,
        [
            ("z", Side::Client, " coins "),
            ("_a2", Side::Server, "score")
        ]
    );
    assert_eq!(scenario.steps[1].save[0].name, "z");
    assert_eq!(
        scenario.steps[1].action,
        Some(Action::Press {
            key: "ButtonA".to_owned(),
            hold: Duration::from_millis(100)
        })
    );
    assert_eq!(
        scenario.steps[2].action,
        Some(Action::Press {
            key: "F1".to_owned(),
            hold: Duration::from_millis(500)
        })
    );
}

#[test]
fn loads_the_committed_scenarios() {
    let scenarios = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("scenarios");
    let boot = Scenario::load(&scenarios.join("boot.toml")).unwrap();
    assert_eq!(boot.name, "boot");
    assert_eq!(boot.steps.len(), 3);
    assert!(
        matches!(&boot.steps[0].wait_for[0], Expectation::Truthy { side: Side::Server, expr } if expr.contains("GetPlayers"))
    );
    assert!(
        matches!(&boot.steps[1].wait_for[0], Expectation::Text { matcher: TextMatch::Exact(text), at } if text == "Coins 50" && at.to_string() == "PlayerGui.NestRaid.Wallet.Coins")
    );
    assert_eq!(
        boot.steps[2].action,
        Some(Action::Screenshot {
            name: "boot".to_owned()
        })
    );

    let raid = Scenario::load(&scenarios.join("loop.toml")).unwrap();
    assert_eq!(raid.name, "loop");
    assert_eq!(raid.steps.len(), 21);
    assert!(raid.prelude.client.contains("LocalPlayer"));
    assert_eq!(
        raid.steps[0].expect[0],
        Expectation::Equals {
            side: Side::Server,
            expr: "home().id".to_owned(),
            value: Value::Number(3.0)
        }
    );
    assert!(
        matches!(&raid.steps[1].action, Some(Action::Arrange { side: Side::Server, luau }) if luau.contains("state.stalls[2]"))
    );
    let lock = raid
        .steps
        .iter()
        .find(|step| step.id.as_str() == "lock-nest")
        .unwrap();
    assert!(
        matches!(&lock.action, Some(Action::Click { element }) if element.to_string() == "PlayerGui.NestRaid.NestPanel.Lock")
    );
    assert!(
        matches!(&lock.wait_for[2], Expectation::SidesAgree { server, client } if server == client && server.contains("lockReadyAt"))
    );
    assert!(
        matches!(&lock.wait_for[3], Expectation::Text { matcher: TextMatch::Contains(text), .. } if text == "Locked")
    );
}

#[test]
fn compares_toml_and_json_values_by_type_and_content() {
    let raw: toml::Table =
        toml::from_str("value = { coins = 1, saved = [true, 'plain'] }").unwrap();
    let expected = Value::try_from(raw["value"].clone()).unwrap();
    let observed = Value::try_from(json!({ "saved": [true, "plain"], "coins": 1.0 })).unwrap();
    assert_eq!(expected, observed);
    assert_ne!(
        expected,
        Value::try_from(json!({ "coins": "1", "saved": [true, "plain"] })).unwrap()
    );
    assert_ne!(
        expected,
        Value::try_from(json!({ "coins": 1, "saved": ["plain", true] })).unwrap()
    );
    assert_ne!(Value::Table(Default::default()), Value::Array(Vec::new()));
    assert_eq!(
        Value::try_from(json!([])).unwrap(),
        Value::Array(Vec::new())
    );
    assert_eq!(
        Value::try_from(json!({})).unwrap(),
        Value::Table(Default::default())
    );
    assert!(
        Value::try_from(json!({ "saved": [null] }))
            .unwrap_err()
            .to_string()
            .contains("cannot be null")
    );
    assert!(Value::try_from(toml::Value::Float(f64::NAN)).is_err());
    assert_eq!(
        Value::try_from(toml::Value::Integer(-(1 << 53))).unwrap(),
        Value::Number(-9_007_199_254_740_992.0)
    );
    assert!(Value::try_from(toml::Value::Integer(i64::MIN)).is_err());
    assert!(Value::try_from(toml::Value::Datetime("2026-12-10".parse().unwrap())).is_err());
}

fn rejects(text: &str, expected: &str) {
    let error = Scenario::parse("test", text).expect_err(text);
    assert!(
        error
            .problems()
            .iter()
            .any(|problem| problem.contains(expected)),
        "{text}\nExpected {expected:?}, got {error}"
    );
}
