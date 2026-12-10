use std::collections::VecDeque;

use super::*;
use crate::replay::{BuildProof, ConsoleProof, Times, Verdict};

struct Fake {
    responses: VecDeque<(Side, &'static str)>,
    calls: Vec<(Side, String)>,
}

impl Fake {
    fn new(responses: &[(Side, &'static str)]) -> Self {
        Self {
            responses: responses.iter().copied().collect(),
            calls: Vec::new(),
        }
    }

    fn run(&mut self, body: &str) -> Report {
        let scenario =
            Scenario::parse("test", &format!("format = 1\nsummary = \"Test\"\n{body}")).unwrap();
        let mut report = Report {
            scenario: scenario.name.clone(),
            scenario_file: "test.toml".into(),
            game: ".".into(),
            utc: String::new(),
            verdict: Verdict::Inconclusive,
            reasons: Vec::new(),
            build: BuildProof::default(),
            session_started: false,
            session_kept: false,
            steps: scenario.steps.iter().map(skipped).collect(),
            arrange_steps: 0,
            consoles: ConsoleProof::default(),
            script_errors: Vec::new(),
            screenshots: Vec::new(),
            slot: None,
            times: Times::default(),
            report_file: "report.json".into(),
        };
        run(self, &scenario, &mut report, &mut |_| {});
        let (verdict, reasons) = super::super::verdict::decide(report.reasons, &report.steps, &[]);
        report.verdict = verdict;
        report.reasons = reasons;
        assert!(self.responses.is_empty());
        report
    }
}

impl StepTools for Fake {
    fn evaluate(&mut self, side: Side, code: &str, _: Duration) -> Result<String, ToolError> {
        let (expected, reply) = self.responses.pop_front().expect("unexpected poll");
        assert_eq!(side, expected);
        self.calls.push((side, code.to_owned()));
        Ok(reply.into())
    }

    fn click(&mut self, _: i32, _: i32, _: Duration) -> Result<(), ToolError> {
        panic!("unexpected click")
    }

    fn press(&mut self, _: &str, _: Duration, _: Duration) -> Result<(), ToolError> {
        panic!("unexpected key press")
    }

    fn screenshot(&mut self, _: Duration) -> Result<Vec<u8>, ToolError> {
        panic!("unexpected screenshot")
    }
}

const EMPTY: &str = r#"{"observations":[]}"#;
const FALSE: &str = r#"{"observations":[{"kind":"falsy","value":false}]}"#;
const TRUE: &str = r#"{"observations":[{"kind":"truthy","value":true}]}"#;
const ERROR: &str = r#"{"observations":[{"kind":"error","message":"not ready"}]}"#;

#[test]
fn wait_and_expect_use_the_same_first_ready_poll_and_skip_the_rest() {
    let mut fake = Fake::new(&[
        (
            Side::Server,
            r#"{"observations":[{"kind":"falsy"},{"kind":"value","value":8}]}"#,
        ),
        (Side::Client, EMPTY),
        (
            Side::Server,
            r#"{"observations":[{"kind":"truthy","value":"<Instance>"},{"kind":"value","value":7}]}"#,
        ),
        (Side::Client, EMPTY),
    ]);
    let report = fake.run(
        r#"
[[step]]
id = "once"
timeout = 5
wait_for = [{ server = "workspace:FindFirstChild('Part')" }]
expect = [{ server = "points", equals = 8 }]
[[step]]
id = "later"
expect = [{ client = "true" }]
"#,
    );
    assert_eq!(report.verdict, Verdict::Fail);
    assert_eq!(report.steps[0].state, StepState::Failed);
    assert_eq!(report.steps[0].wait_for[0].observation, Observation::True);
    assert_eq!(report.steps[0].expect[0].observed, json!(7.0));
    assert_eq!(report.steps[1].state, StepState::Skipped);
    assert_eq!(report.reasons[0].code, ReasonCode::ExpectationFalse);
}

#[test]
fn last_wait_poll_decides_at_timeout() {
    for (last, expected) in [(FALSE, Verdict::Fail), (ERROR, Verdict::Inconclusive)] {
        let mut fake = Fake::new(&[
            (Side::Server, FALSE),
            (Side::Client, EMPTY),
            (Side::Server, last),
            (Side::Client, EMPTY),
        ]);
        let report = fake.run(
            r#"
[[step]]
id = "wait"
timeout = 0.18
wait_for = [{ server = "ready()" }]
"#,
        );
        assert_eq!(report.verdict, expected);
    }
}

#[test]
fn the_first_ready_poll_commits_saves_to_both_peers() {
    let mut fake = Fake::new(&[
        (
            Side::Server,
            r#"{"observations":[{"kind":"falsy"},{"kind":"value","value":"old"}]}"#,
        ),
        (Side::Client, EMPTY),
        (
            Side::Server,
            r#"{"observations":[{"kind":"truthy","value":true},{"kind":"value","value":"new"}]}"#,
        ),
        (Side::Client, EMPTY),
        (Side::Server, TRUE),
        (Side::Client, TRUE),
    ]);
    let report = fake.run(
        r#"
[[step]]
id = "save"
timeout = 5
wait_for = [{ server = "ready()" }]
save = { memo = { server = "value()" } }
[[step]]
id = "read"
expect = [{ server = "saved.memo == 'new'" }, { client = "saved.memo == 'new'" }]
"#,
    );
    assert_eq!(report.verdict, Verdict::Pass);
    for (_, code) in &fake.calls[4..] {
        assert!(code.contains(r#"local saved = {["memo"] = "new"}"#));
    }
    assert!(
        report
            .steps
            .iter()
            .all(|step| step.state == StepState::Passed)
    );
}
