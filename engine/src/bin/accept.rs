use std::{
    collections::BTreeSet,
    env, fs,
    num::NonZeroUsize,
    path::{Path, PathBuf},
    process::{Command, ExitCode, Output},
    sync::atomic::{AtomicBool, Ordering},
    thread,
    time::{Duration, Instant},
};

use chrono::Utc;
use clap::{Parser, Subcommand};
use heph::{
    forge, queue,
    replay::{ReasonCode, Report, Verdict},
    studio::Studio,
};
use serde::Serialize;
use serde_json::Value;

#[path = "accept/mcp.rs"]
mod mcp;

const EDIT_TIMEOUT: Duration = Duration::from_secs(10);
const SAMPLE_INTERVAL: Duration = Duration::from_millis(250);
const EDIT_SCRIPT: &str = include_str!("accept_edit.luau");
const STALE_PATH: &str = r#"["ReplicatedStorage", "TS", "rules"]"#;

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

#[derive(Parser)]
#[command(about = "Verify heph replays in the real Roblox Studio")]
struct Cli {
    #[command(subcommand)]
    mode: Mode,
}

#[derive(Subcommand)]
enum Mode {
    /// Run boot and loop on cold and kept sessions.
    Pass {
        #[arg(long, default_value = "1")]
        runs: NonZeroUsize,
    },
    /// Check a compiler-only session, false observations, runtime errors, input, and
    /// stale script source.
    Faults,
    /// Start two replays of one game together and count the Studio processes while they run.
    Queue,
    /// Start replays of two games together. Each one opens its own Studio beside the other.
    Parallel {
        /// The game folder of another worktree, with its packages installed.
        #[arg(long, value_name = "DIR")]
        second: PathBuf,
    },
    /// Call the scenario tool over stdio on cold and kept sessions.
    Mcp,
}

#[derive(Clone, Copy)]
struct Expected {
    verdict: Verdict,
    reason: Option<ReasonCode>,
    message: Option<&'static str>,
    started: bool,
}

impl Expected {
    fn pass(started: bool) -> Self {
        Self {
            verdict: Verdict::Pass,
            reason: None,
            message: None,
            started,
        }
    }

    fn fault(verdict: Verdict, reason: ReasonCode, started: bool) -> Self {
        Self {
            verdict,
            reason: Some(reason),
            message: None,
            started,
        }
    }

    fn containing(self, text: &'static str) -> Self {
        Self {
            message: Some(text),
            ..self
        }
    }
}

#[derive(Serialize)]
struct Case {
    label: String,
    expected: Verdict,
    expected_reason: Option<ReasonCode>,
    problems: Vec<String>,
    report: Option<Report>,
    #[serde(skip_serializing_if = "Option::is_none")]
    mcp: Option<mcp::Evidence>,
}

impl Case {
    fn new(label: &str, expected: Expected) -> Self {
        Self {
            label: label.to_owned(),
            expected: expected.verdict,
            expected_reason: expected.reason,
            problems: Vec::new(),
            report: None,
            mcp: None,
        }
    }
}

#[derive(Serialize)]
struct Summary {
    mode: &'static str,
    passed: bool,
    cases: Vec<Case>,
    totals: Vec<TotalTimes>,
    studio_samples: Option<StudioSamples>,
    problems: Vec<String>,
}

#[derive(Serialize)]
struct StudioSamples {
    samples: usize,
    samples_with_studio: usize,
    longest_gap_ms: u128,
    most_at_once: usize,
    studio_pids: BTreeSet<u32>,
}

#[derive(Serialize)]
struct TotalTimes {
    label: &'static str,
    passed: usize,
    runs: usize,
    median_ms: f64,
    min_ms: u128,
    max_ms: u128,
}

struct Suite {
    engine: PathBuf,
    game: PathBuf,
    second: Option<PathBuf>,
    heph: PathBuf,
    studio: Option<u32>,
    summary: Summary,
}

fn main() -> ExitCode {
    match run(Cli::parse().mode) {
        Ok(true) => ExitCode::SUCCESS,
        Ok(false) => ExitCode::from(1),
        Err(error) => {
            eprintln!("{error}");
            ExitCode::from(1)
        }
    }
}

fn run(mode: Mode) -> Result<bool> {
    let engine = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let game = engine.join("../games/nest-raid").canonicalize()?;
    let name = match mode {
        Mode::Pass { .. } => "pass",
        Mode::Faults => "faults",
        Mode::Queue => "queue",
        Mode::Parallel { .. } => "parallel",
        Mode::Mcp => "mcp",
    };
    let second = match &mode {
        Mode::Parallel { second } => Some(second.canonicalize()?),
        _ => None,
    };
    let mut suite = Suite {
        engine,
        game,
        second,
        heph: PathBuf::new(),
        studio: None,
        summary: Summary {
            mode: name,
            passed: false,
            cases: Vec::new(),
            totals: Vec::new(),
            studio_samples: None,
            problems: Vec::new(),
        },
    };
    let result = suite.run(mode);
    if let Err(error) = result {
        suite.summary.problems.push(error.to_string());
    }
    suite.summary.passed = suite.summary.problems.is_empty()
        && !suite.summary.cases.is_empty()
        && suite
            .summary
            .cases
            .iter()
            .all(|case| case.problems.is_empty());
    for problem in &suite.summary.problems {
        eprintln!("{problem}");
    }
    let dir = suite.engine.join("results");
    fs::create_dir_all(&dir)?;
    let file = dir.join(format!(
        "accept-{name}-{}.json",
        Utc::now().format("%Y%m%dT%H%M%S%.9fZ")
    ));
    fs::write(&file, serde_json::to_vec_pretty(&suite.summary)?)?;
    println!("Result at {}", file.display());
    Ok(suite.summary.passed)
}

impl Suite {
    fn run(&mut self, mode: Mode) -> Result<()> {
        if let Some(pid) = forge::guard(&self.game)? {
            return Err(format!("Acceptance needs a cold start. Studio PID {pid} already runs in this game's Forge session.").into());
        }
        for game in self.games() {
            if forge::status(&game)?.is_some() {
                return Err(format!(
                    "Acceptance needs a cold start. A Forge session already runs for {}.",
                    game.display()
                )
                .into());
            }
        }
        let run = (|| {
            self.heph = build_heph(&self.engine)?;
            println!(
                "{:<24} {:<12} {:>7} {:>7} {:>7} {:>7} {:>7} {:>7} {:>7} {:>7} {:>7}",
                "Check",
                "Verdict",
                "Total",
                "Queue",
                "Open",
                "Proof",
                "Start",
                "Steps",
                "Logs",
                "Stop",
                "Close"
            );
            println!("Times in milliseconds.");
            match mode {
                Mode::Pass { runs } => self.pass(runs.get()),
                Mode::Faults => self.faults(),
                Mode::Queue => self.queue(),
                Mode::Parallel { .. } => self.parallel(),
                Mode::Mcp => self.mcp(),
            }
        })();
        if let Err(error) = self.close() {
            self.summary
                .problems
                .push(format!("Cleanup failed. {error}"));
        }
        run
    }

    /// Hold the machine alone, so that a step of this run never cuts a replay of another
    /// process.
    fn slot(&self, label: &str) -> Result<queue::Slot> {
        let request = queue::Request {
            label: format!("accept {label}"),
            dir: self.game.clone(),
            shared: false,
        };
        Ok(queue::acquire(&queue::home(), &request, &mut |_| {})?)
    }

    fn games(&self) -> Vec<PathBuf> {
        std::iter::once(self.game.clone())
            .chain(self.second.clone())
            .collect()
    }

    fn close(&mut self) -> Result<()> {
        let _slot = self.slot("cleanup")?;
        self.guard_studio()?;
        for game in self.games() {
            forge::down(&game)?;
            if forge::guard(&game)?.is_some() || forge::status(&game)?.is_some() {
                return Err(format!(
                    "Expected no Studio and no Forge session for {}.",
                    game.display()
                )
                .into());
            }
        }
        self.studio = None;
        Ok(())
    }

    fn guard_studio(&self) -> Result<Option<u32>> {
        let running = forge::guard(&self.game)?;
        if let Some(pid) = running
            && self.studio != Some(pid)
        {
            return Err(format!("Studio PID {pid} is outside this acceptance run.").into());
        }
        Ok(running)
    }

    fn pass(&mut self, runs: usize) -> Result<()> {
        for index in 0..runs {
            self.case(
                "cold boot",
                "scenarios/boot.toml",
                false,
                Expected::pass(true),
            );
            if forge::guard(&self.game)?.is_some() || forge::status(&self.game)?.is_some() {
                self.summary
                    .problems
                    .push("Cold boot left its Studio or Forge session running.".into());
                self.close()?;
            }
            self.case(
                "cold loop, kept",
                "scenarios/loop.toml",
                true,
                Expected::pass(true),
            );
            self.case(
                "warm boot",
                "scenarios/boot.toml",
                false,
                Expected::pass(false),
            );
            self.case(
                "warm loop",
                "scenarios/loop.toml",
                false,
                Expected::pass(false),
            );
            if index + 1 < runs {
                self.close()?;
            }
        }
        if runs > 1 {
            for label in ["cold boot", "cold loop, kept", "warm boot", "warm loop"] {
                let mut times: Vec<_> = self
                    .summary
                    .cases
                    .iter()
                    .filter(|case| case.label == label && case.problems.is_empty())
                    .filter_map(|case| case.report.as_ref().map(|report| report.times.total_ms))
                    .collect();
                times.sort_unstable();
                if let (Some(first), Some(last)) = (times.first(), times.last()) {
                    let median =
                        (times[(times.len() - 1) / 2] + times[times.len() / 2]) as f64 / 2.0;
                    println!(
                        "{label:<24} median {median:.1} ms, range {first} to {last} ms ({} of {runs} passed)",
                        times.len()
                    );
                    self.summary.totals.push(TotalTimes {
                        label,
                        passed: times.len(),
                        runs,
                        median_ms: median,
                        min_ms: *first,
                        max_ms: *last,
                    });
                }
            }
        }
        Ok(())
    }

    /// A replay that adds Studio to a session that ran before it closes Studio again and
    /// leaves the compiler of that session running.
    fn compiler_session(&mut self) -> Result<()> {
        forge::run(&self.game, &["up"])?;
        if forge::guard(&self.game)?.is_some() {
            return Err("forge up without --studio opened Studio.".into());
        }
        self.case(
            "compiler session",
            "scenarios/boot.toml",
            false,
            Expected::pass(true),
        );
        let studio = forge::guard(&self.game)?;
        let session = forge::status(&self.game)?.is_some();
        if studio.is_some() || !session {
            self.summary.problems.push(format!(
                "Expected no Studio and a live compiler session after the replay. Studio PID {studio:?}, session {session}."
            ));
        }
        self.close()
    }

    fn faults(&mut self) -> Result<()> {
        use ReasonCode::*;
        self.compiler_session()?;
        let fail = Verdict::Fail;
        let inconclusive = Verdict::Inconclusive;
        for (case, expected) in [
            (
                "false-expect",
                Expected::fault(fail, ExpectationFalse, true),
            ),
            ("false-wait", Expected::fault(fail, ExpectationFalse, false)),
            (
                "server-error",
                Expected::fault(fail, ScriptError, false)
                    .containing("heph acceptance server error"),
            ),
            (
                "client-error",
                Expected::fault(fail, ScriptError, false)
                    .containing("heph acceptance client error"),
            ),
            (
                "missing-button",
                Expected::fault(inconclusive, StepDidNotFinish, false)
                    .containing("The GUI element is missing"),
            ),
            (
                "expression-error",
                Expected::fault(inconclusive, StepDidNotFinish, false),
            ),
            ("jump", Expected::pass(false)),
        ] {
            self.case(case, &format!("acceptance/{case}.toml"), true, expected);
        }
        self.stale_place()?;
        self.case(
            "restored boot",
            "scenarios/boot.toml",
            false,
            Expected::pass(false),
        );
        Ok(())
    }

    fn stale_place(&mut self) -> Result<()> {
        if self.guard_studio()?.is_none() {
            return Err("The stale-place check needs the kept Forge Studio.".into());
        }
        let mut studio = Studio::connect(&self.game)?;
        let slot = self.slot("stale-place edit")?;
        let original = edit(&mut studio, "read", None)?;
        let changed = edit(&mut studio, "change", None);
        drop(slot);
        if changed.is_ok() {
            self.case(
                "stale-place",
                "scenarios/boot.toml",
                false,
                Expected::fault(
                    Verdict::Inconclusive,
                    ReasonCode::PlaceNotCurrentBuild,
                    false,
                )
                .containing(STALE_PATH),
            );
        }
        let slot = self.slot("stale-place restore");
        let restored = edit(&mut studio, "restore", Some(&original)).and_then(|source| {
            if source == original {
                Ok(source)
            } else {
                Err("Studio did not restore the original script source.".into())
            }
        });
        if let Err(error) = restored {
            self.summary
                .problems
                .push(format!("Restoring the edit peer failed. {error}"));
        }
        slot?;
        changed?;
        Ok(())
    }

    /// Neither replay keeps its session, so each one starts and closes its own Studio. The
    /// two replays play one game, so they run one after the other.
    fn queue(&mut self) -> Result<()> {
        let game = self.game.clone();
        let (held, evidence) = self.together(
            [
                ("queued boot", &game, "scenarios/boot.toml"),
                ("queued loop", &game, "scenarios/loop.toml"),
            ],
            false,
        )?;
        if let [(_, first_released), (second_taken, _)] = held.as_slice() {
            println!("The first replay released its slot at {first_released}.");
            println!("The second replay took its slot at {second_taken}.");
            if first_released > second_taken {
                self.summary
                    .problems
                    .push("The two replays of one game held slots at the same time.".into());
            }
        }
        if evidence.most_at_once != 1 || evidence.studio_pids.len() != 2 {
            self.summary.problems.push(
                "Expected two Studio processes, one after the other, and never two at once.".into(),
            );
        }
        self.summary.studio_samples = Some(evidence);
        Ok(())
    }

    /// Two games replay together. When the memory covers two Studios, each replay opens its
    /// own Studio beside the other and drives only its own.
    fn parallel(&mut self) -> Result<()> {
        let first = self.game.clone();
        let second = self
            .second
            .clone()
            .ok_or("The parallel check needs --second.")?;
        if let Some(available) = queue::available_mb() {
            println!("{available} MB of memory is available before the replays.");
        }
        // The replays keep their sessions, so that the check can ask which Studio each
        // session tagged. Two worktrees of one game have the same code, so a replay that
        // drove the other Studio would still pass.
        let (held, evidence) = self.together(
            [
                ("parallel boot", &first, "scenarios/boot.toml"),
                ("parallel loop", &second, "scenarios/loop.toml"),
            ],
            true,
        )?;
        let mut instances = Vec::new();
        for game in [&first, &second] {
            match Studio::connect(game) {
                Ok(studio) => instances.push(studio.instance().to_owned()),
                Err(error) => self.summary.problems.push(format!(
                    "Cannot find the tagged Studio of {}. {error}",
                    game.display()
                )),
            }
        }
        println!("Studio instances by game: {instances:?}.");
        if let [one, two] = instances.as_slice()
            && one == two
        {
            self.summary
                .problems
                .push("Both sessions tagged the same Studio.".into());
        }
        for game in [&first, &second] {
            forge::down(game)?;
        }
        if let [(_, first_released), (second_taken, _)] = held.as_slice() {
            println!("The first replay released its slot at {first_released}.");
            println!("The second replay took its slot at {second_taken}.");
            if first_released <= second_taken {
                self.summary.problems.push(
                    "The replays of two games did not overlap. Their output shows why the second one waited.".into(),
                );
            }
        }
        if evidence.most_at_once != 2 || evidence.studio_pids.len() != 2 {
            self.summary
                .problems
                .push("Expected two Studio processes running at the same time.".into());
        }
        self.summary.studio_samples = Some(evidence);
        Ok(())
    }

    /// Start two replays at the same moment, judge each one, and sample the Studio processes
    /// until both end. Returns the slot intervals in order of taking.
    fn together(
        &mut self,
        runs: [(&str, &Path, &'static str); 2],
        keep: bool,
    ) -> Result<(Vec<(String, String)>, StudioSamples)> {
        let done = AtomicBool::new(false);
        let suite = &*self;
        let (samples, outputs) = thread::scope(|scope| {
            let sampler = scope.spawn(|| {
                let mut samples = Vec::new();
                while !done.load(Ordering::Relaxed) {
                    samples.push((Instant::now(), forge::pids(forge::STUDIO_IMAGE)));
                    thread::sleep(SAMPLE_INTERVAL);
                }
                samples
            });
            let replays = runs.map(|(_, game, scenario)| {
                scope.spawn(move || suite.heph_in(game, scenario, keep).output())
            });
            let outputs = replays.map(|replay| replay.join());
            done.store(true, Ordering::Relaxed);
            (sampler.join(), outputs)
        });
        let mut held = Vec::new();
        for ((label, _, _), output) in runs.into_iter().zip(outputs) {
            let mut case = Case::new(label, Expected::pass(true));
            let output = output.map_err(|_| "A replay thread panicked.")??;
            match self.judge(&output, keep, Expected::pass(true), &mut case.problems) {
                Ok(report) => {
                    match &report.slot {
                        Some(slot) => {
                            held.push((slot.taken_utc.clone(), slot.released_utc.clone()));
                        }
                        None => case.problems.push("The replay held no slot.".into()),
                    }
                    case.report = Some(report);
                }
                Err(error) => case.problems.push(error.to_string()),
            }
            for line in String::from_utf8_lossy(&output.stderr)
                .lines()
                .filter(|line| line.starts_with("waiting"))
            {
                println!("{label}: {line}");
            }
            self.record(case);
        }
        held.sort();
        let samples = samples.map_err(|_| "The Studio sampler panicked.")?;
        let mut evidence = StudioSamples {
            samples: samples.len(),
            samples_with_studio: 0,
            longest_gap_ms: 0,
            most_at_once: 0,
            studio_pids: BTreeSet::new(),
        };
        for pair in samples.windows(2) {
            evidence.longest_gap_ms = evidence
                .longest_gap_ms
                .max(pair[1].0.duration_since(pair[0].0).as_millis());
        }
        for (_, pids) in samples {
            let pids = pids?;
            evidence.samples_with_studio += usize::from(!pids.is_empty());
            evidence.most_at_once = evidence.most_at_once.max(pids.len());
            evidence.studio_pids.extend(pids);
        }
        println!(
            "{} samples, {} with Studio, longest gap {} ms, {} Studio at most, Studio PIDs {:?}.",
            evidence.samples,
            evidence.samples_with_studio,
            evidence.longest_gap_ms,
            evidence.most_at_once,
            evidence.studio_pids
        );
        Ok((held, evidence))
    }

    fn case(&mut self, label: &str, scenario: &str, keep: bool, expected: Expected) {
        let mut case = Case::new(label, expected);
        match self.replay_case(scenario, keep, expected, &mut case.problems) {
            Ok(report) => case.report = Some(report),
            Err(error) => case.problems.push(error.to_string()),
        }
        self.record(case);
    }

    fn record(&mut self, case: Case) {
        let label = &case.label;
        if let Some(report) = &case.report {
            let time = &report.times;
            println!(
                "{label:<24} {:<12} {:>7} {:>7} {:>7} {:>7} {:>7} {:>7} {:>7} {:>7} {:>7}",
                report.verdict,
                time.total_ms,
                time.queue_ms,
                time.open_ms,
                time.build_proof_ms,
                time.playtest_start_ms,
                time.steps_ms,
                time.consoles_ms,
                time.playtest_stop_ms,
                time.close_ms
            );
        }
        for problem in &case.problems {
            eprintln!("{label}: {problem}");
        }
        self.summary.cases.push(case);
    }

    fn heph(&self, scenario: &str, keep: bool) -> Command {
        self.heph_in(&self.game, scenario, keep)
    }

    fn heph_in(&self, game: &Path, scenario: &str, keep: bool) -> Command {
        let mut child = Command::new(&self.heph);
        child
            .current_dir(&self.engine)
            .args(["replay", scenario, "--game"])
            .arg(game)
            .arg("--json");
        if keep {
            child.arg("--keep");
        }
        child
    }

    fn replay_case(
        &mut self,
        scenario: &str,
        keep: bool,
        expected: Expected,
        problems: &mut Vec<String>,
    ) -> Result<Report> {
        self.guard_studio()?;
        let output = self.heph(scenario, keep).output()?;
        let report = self.judge(&output, keep, expected, problems)?;
        if report.session_started {
            self.studio = forge::guard(&self.game)?;
        }
        Ok(report)
    }

    fn judge(
        &self,
        output: &Output,
        keep: bool,
        expected: Expected,
        problems: &mut Vec<String>,
    ) -> Result<Report> {
        let report: Report = serde_json::from_slice(&output.stdout).map_err(|error| {
            format!(
                "heph did not return a JSON report. {error}\n{}",
                String::from_utf8_lossy(&output.stderr)
            )
        })?;
        if output.status.code() != Some(i32::from(expected.verdict.exit_code())) {
            problems.push(format!(
                "Expected exit {}, got {}.",
                expected.verdict.exit_code(),
                output.status
            ));
        }
        let printed: Value = serde_json::from_slice(&output.stdout)?;
        check_report(&report, &printed, keep, expected, problems)?;
        Ok(report)
    }
}

fn check_report(
    report: &Report,
    evidence: &Value,
    keep: bool,
    expected: Expected,
    problems: &mut Vec<String>,
) -> Result<()> {
    if report.verdict != expected.verdict {
        let reasons = report
            .reasons
            .iter()
            .map(|reason| reason.message.as_str())
            .collect::<Vec<_>>()
            .join(" ");
        problems.push(format!(
            "Expected {}, got {}. {reasons}",
            expected.verdict, report.verdict
        ));
    }
    if report.session_started != expected.started
        || report.session_kept != (expected.started && keep)
    {
        problems.push(format!(
            "Unexpected session ownership. Started {}, kept {}.",
            report.session_started, report.session_kept
        ));
    }
    if let Some(code) = expected.reason
        && !report.reasons.iter().any(|reason| {
            reason.code == code
                && expected
                    .message
                    .is_none_or(|text| reason.message.contains(text))
        })
    {
        problems.push(format!(
            "Expected reason {code:?} with text {:?}.",
            expected.message
        ));
    }
    if report.verdict == Verdict::Pass
        && !(report.build.edit_matches && report.build.play_matches && report.build.build_unchanged)
    {
        problems.push("PASS lacked one or more build checks.".into());
    }
    let consoles = &report.consoles;
    if report.verdict == Verdict::Pass
        && !(consoles.server_marker && consoles.client_marker && consoles.dropped == 0)
    {
        problems.push("PASS lacked the proof of a complete console read.".into());
    }
    let written: Value = serde_json::from_slice(&fs::read(&report.report_file)?)?;
    if evidence != &written {
        problems.push("The JSON returned by heph differs from report.json.".into());
    }
    Ok(())
}

fn build_heph(engine: &Path) -> Result<PathBuf> {
    let output = Command::new(env::var_os("CARGO").unwrap_or_else(|| "cargo".into()))
        .current_dir(engine)
        .args([
            "build",
            "--locked",
            "--bin",
            "heph",
            "--message-format=json",
        ])
        .output()?;
    if !output.status.success() {
        return Err(format!(
            "Cannot build heph. {}",
            String::from_utf8_lossy(&output.stderr)
        )
        .into());
    }
    String::from_utf8(output.stdout)?
        .lines()
        .filter_map(|line| serde_json::from_str::<Value>(line).ok())
        .find_map(|message| {
            if message["reason"] == "compiler-artifact" && message["target"]["name"] == "heph" {
                message["executable"].as_str().map(PathBuf::from)
            } else {
                None
            }
        })
        .ok_or_else(|| "Cargo did not report the heph executable.".into())
}

fn edit(studio: &mut Studio, action: &str, source: Option<&str>) -> Result<String> {
    let json = serde_json::to_string(&source)?;
    let mut equals = String::new();
    while json.contains(&format!("]{equals}]")) {
        equals.push('=');
    }
    let args = format!("\"{action}\", [{equals}[{json}]{equals}]");
    let code = format!("{EDIT_SCRIPT}\nreturn edit({args})");
    studio
        .execute("edit", &code, EDIT_TIMEOUT)
        .map_err(Into::into)
}
