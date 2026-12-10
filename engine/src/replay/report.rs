use std::{fmt, path::PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum Verdict {
    Pass,
    Fail,
    Inconclusive,
}

impl Verdict {
    pub fn exit_code(self) -> u8 {
        match self {
            Self::Pass => 0,
            Self::Fail => 1,
            Self::Inconclusive => 2,
        }
    }
}

impl fmt::Display for Verdict {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.pad(match self {
            Self::Pass => "PASS",
            Self::Fail => "FAIL",
            Self::Inconclusive => "INCONCLUSIVE",
        })
    }
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum ReasonCode {
    ScenarioInvalid,
    QueueFailed,
    ForeignStudio,
    StudioUpdating,
    SessionFailed,
    BuildHasErrors,
    ToolsNotConnected,
    PlaceNotCurrentBuild,
    BuildChangedDuringReplay,
    PlaytestDidNotStart,
    ExpectationFalse,
    ScriptError,
    StepDidNotFinish,
    StudioToolFailed,
    ConsolesNotRead,
    PlaytestDidNotStop,
    StudioDidNotClose,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct Reason {
    pub code: ReasonCode,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub step_id: Option<String>,
}

impl Reason {
    pub(super) fn new(code: ReasonCode, message: impl ToString) -> Self {
        Self {
            code,
            message: message.to_string(),
            step_id: None,
        }
    }

    pub(super) fn at_step(mut self, id: &str) -> Self {
        self.step_id = Some(id.to_owned());
        self
    }
}

#[derive(Debug, Default, Deserialize, Serialize)]
pub struct BuildProof {
    pub started_at: Option<String>,
    pub script_count: Option<usize>,
    pub digest: Option<String>,
    pub edit_matches: bool,
    pub play_matches: bool,
    pub build_unchanged: bool,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum StepState {
    Passed,
    Failed,
    DidNotFinish,
    Skipped,
}

impl fmt::Display for StepState {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(match self {
            Self::Passed => "passed",
            Self::Failed => "failed",
            Self::DidNotFinish => "did-not-finish",
            Self::Skipped => "skipped",
        })
    }
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Observation {
    True,
    False,
    Error,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct ExpectedResult {
    pub expression: String,
    pub expected: Value,
    pub observation: Observation,
    pub observed: Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct StepReport {
    pub id: String,
    pub action: Option<String>,
    pub state: StepState,
    pub ms: u128,
    pub wait_for: Vec<ExpectedResult>,
    pub expect: Vec<ExpectedResult>,
    pub note: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct ScriptError {
    pub message: String,
    pub stack: Vec<String>,
}

/// What the console read saw before the playtest stopped. The read is complete when
/// both markers arrived and Studio dropped no entry.
#[derive(Debug, Default, Deserialize, Serialize)]
pub struct ConsoleProof {
    pub server_marker: bool,
    pub client_marker: bool,
    pub entries: usize,
    pub dropped: u64,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct Screenshot {
    pub file: PathBuf,
    pub bytes: usize,
    pub width: u32,
    pub height: u32,
    pub colours: usize,
}

#[derive(Debug, Default, Deserialize, Serialize)]
pub struct Times {
    pub queue_ms: u128,
    pub open_ms: u128,
    pub build_proof_ms: u128,
    pub playtest_start_ms: u128,
    pub steps_ms: u128,
    pub consoles_ms: u128,
    pub playtest_stop_ms: u128,
    pub close_ms: u128,
    pub total_ms: u128,
}

/// When this replay held the machine's playtest slot. `taken_utc` is read after the
/// slot is taken and `released_utc` before it is released, so two replays that
/// overlapped would show overlapping intervals.
#[derive(Debug, Deserialize, Serialize)]
pub struct SlotUse {
    pub taken_utc: String,
    pub released_utc: String,
}

/// Evidence and verdict for one replay, also written to report.json.
#[derive(Debug, Deserialize, Serialize)]
pub struct Report {
    pub scenario: String,
    pub scenario_file: PathBuf,
    pub game: PathBuf,
    pub utc: String,
    pub verdict: Verdict,
    pub reasons: Vec<Reason>,
    pub build: BuildProof,
    pub session_started: bool,
    pub session_kept: bool,
    pub steps: Vec<StepReport>,
    pub arrange_steps: usize,
    pub script_errors: Vec<ScriptError>,
    pub consoles: ConsoleProof,
    pub screenshots: Vec<Screenshot>,
    pub slot: Option<SlotUse>,
    pub times: Times,
    pub report_file: PathBuf,
}

impl fmt::Display for Report {
    fn fmt(&self, out: &mut fmt::Formatter<'_>) -> fmt::Result {
        writeln!(out, "{} {}", self.verdict, self.scenario)?;
        for reason in &self.reasons {
            writeln!(out, "  {}", reason.message.replace(['\r', '\n'], " "))?;
        }
        let time = &self.times;
        writeln!(
            out,
            "  {} ms total (queue {}, open {}, build proof {}, playtest start {}, steps {}, consoles {}, playtest stop {}, close {})",
            time.total_ms,
            time.queue_ms,
            time.open_ms,
            time.build_proof_ms,
            time.playtest_start_ms,
            time.steps_ms,
            time.consoles_ms,
            time.playtest_stop_ms,
            time.close_ms
        )?;
        writeln!(out, "Report at {}", self.report_file.display())
    }
}
