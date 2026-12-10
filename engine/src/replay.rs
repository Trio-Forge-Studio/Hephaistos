mod actions;
mod build;
mod consoles;
mod luau;
mod report;
mod session;
mod steps;
mod verdict;

use std::{
    fs, io,
    path::{self, Path, PathBuf},
    time::Instant,
};

use chrono::Utc;

use crate::scenario::{Action, Scenario};

use self::{build::Snapshot, session::Session};
pub use report::{
    BuildProof, ExpectedResult, Observation, Reason, ReasonCode, Report, Screenshot, ScriptError,
    StepReport, StepState, Times, Verdict,
};

/// A scenario path or bare name, the game project, and the session retention choice.
pub struct Request {
    pub scenario: PathBuf,
    pub game: PathBuf,
    pub keep: bool,
}

/// Replay one scenario synchronously and write its report. Progress runs once per step.
pub fn replay(request: Request, mut progress: impl FnMut(&StepReport)) -> Report {
    let started = Instant::now();
    let now = Utc::now();
    let game = absolute(request.game);
    let file = if request.scenario.extension().is_none()
        && matches!(
            request.scenario.components().collect::<Vec<_>>().as_slice(),
            [path::Component::Normal(_)]
        ) {
        game.join("scenarios")
            .join(request.scenario)
            .with_extension("toml")
    } else {
        absolute(request.scenario)
    };
    let name = file
        .file_stem()
        .and_then(|stem| stem.to_str())
        .unwrap_or("scenario");
    let label: String = name
        .chars()
        .take(72)
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_') {
                ch
            } else {
                '_'
            }
        })
        .collect();
    let directory = game
        .join(".heph/replays")
        .join(format!("{}-{label}", now.format("%Y%m%dT%H%M%S%.9fZ")));
    let mut report = Report {
        scenario: name.to_owned(),
        scenario_file: file,
        game,
        utc: now.to_rfc3339_opts(chrono::SecondsFormat::AutoSi, true),
        verdict: Verdict::Inconclusive,
        reasons: Vec::new(),
        build: BuildProof::default(),
        session_started: false,
        session_kept: false,
        steps: Vec::new(),
        arrange_steps: 0,
        script_errors: Vec::new(),
        screenshots: Vec::new(),
        times: Times::default(),
        report_file: directory.join("report.json"),
    };
    let directory_ready = match prepare(&report.game, &directory) {
        Ok(()) => true,
        Err(error) => {
            report.reasons.push(Reason::new(
                ReasonCode::SessionFailed,
                format!(
                    "Cannot create the report directory {}. {error}",
                    directory.display()
                ),
            ));
            false
        }
    };
    match Scenario::load(&report.scenario_file) {
        Ok(scenario) => {
            report
                .steps
                .extend(scenario.steps.iter().map(steps::skipped));
            report.arrange_steps = scenario
                .steps
                .iter()
                .filter(|step| matches!(step.action, Some(Action::Arrange { .. })))
                .count();
            if directory_ready {
                let mut session = Session::default();
                if let Err(reason) = play(&scenario, &mut report, &mut session, &mut progress) {
                    report.reasons.push(reason);
                }
                report.session_started = session.started;
                report.session_kept = session.started && request.keep;
                let phase = Instant::now();
                if let Err(reason) = session.close(&report.game, request.keep) {
                    report.reasons.push(reason);
                }
                report.times.close_ms = phase.elapsed().as_millis();
            }
        }
        Err(error) => report.reasons.extend(
            error
                .problems()
                .iter()
                .map(|message| Reason::new(ReasonCode::ScenarioInvalid, message)),
        ),
    }
    for step in report
        .steps
        .iter()
        .filter(|step| step.state == StepState::Skipped)
    {
        progress(step);
    }
    report.times.total_ms = started.elapsed().as_millis();
    (report.verdict, report.reasons) =
        verdict::decide(report.reasons, &report.steps, &report.script_errors);
    if directory_ready && let Err(error) = write_report(&report) {
        report.reasons.push(Reason::new(
            ReasonCode::SessionFailed,
            format!("Cannot write {}. {error}", report.report_file.display()),
        ));
        report.verdict = Verdict::Inconclusive;
    }
    report
}

fn play(
    scenario: &Scenario,
    report: &mut Report,
    session: &mut Session,
    progress: &mut impl FnMut(&StepReport),
) -> Result<(), Reason> {
    let phase = Instant::now();
    let opened = session.open(&report.game);
    report.times.open_ms = phase.elapsed().as_millis();
    opened?;

    let phase = Instant::now();
    let snapshot = Snapshot::read(&report.game);
    report.times.build_proof_ms = phase.elapsed().as_millis();
    let snapshot = snapshot?;
    report.build = snapshot.describe()?;

    let phase = Instant::now();
    let connecting = Session::connect();
    report.times.open_ms += phase.elapsed().as_millis();
    let mut studio = connecting?;
    let phase = Instant::now();
    let stopped = studio
        .playtest_running()
        .map(|running| running.then(|| studio.stop_playtest()))
        .map_err(|error| Reason::new(ReasonCode::SessionFailed, error));
    report.times.open_ms += phase.elapsed().as_millis();
    if let Some(Err(error)) = stopped? {
        report
            .reasons
            .push(Reason::new(ReasonCode::PlaytestDidNotStop, error));
        return Err(Reason::new(
            ReasonCode::SessionFailed,
            "The existing playtest did not stop.",
        ));
    }

    let phase = Instant::now();
    let edit_proved = snapshot.prove_edit(&mut studio);
    report.times.build_proof_ms += phase.elapsed().as_millis();
    edit_proved?;
    report.build.edit_matches = true;

    let phase = Instant::now();
    let log_window = consoles::window_start();
    let playtest = studio.start_playtest();
    report.times.playtest_start_ms = phase.elapsed().as_millis();
    match playtest {
        Err(error) => report
            .reasons
            .push(Reason::new(ReasonCode::PlaytestDidNotStart, error)),
        Ok(()) => {
            let phase = Instant::now();
            let play_proved = snapshot.prove_play(&mut studio);
            report.times.build_proof_ms += phase.elapsed().as_millis();
            match play_proved {
                Ok(()) => {
                    report.build.play_matches = true;
                    let phase = Instant::now();
                    steps::run(&mut studio, scenario, report, progress);
                    report.times.steps_ms = phase.elapsed().as_millis();
                }
                Err(reason) => report.reasons.push(reason),
            }
            let phase = Instant::now();
            report.reasons.extend(consoles::read(
                &mut studio,
                log_window,
                &mut report.script_errors,
            ));
            report.times.consoles_ms = phase.elapsed().as_millis();
        }
    }
    let phase = Instant::now();
    if let Err(error) = studio.stop_playtest() {
        report
            .reasons
            .push(Reason::new(ReasonCode::PlaytestDidNotStop, error));
    }
    report.times.playtest_stop_ms = phase.elapsed().as_millis();

    let phase = Instant::now();
    match snapshot.prove_unchanged(&report.game) {
        Ok(()) => report.build.build_unchanged = true,
        Err(reason) => report.reasons.push(reason),
    }
    report.times.build_proof_ms += phase.elapsed().as_millis();
    Ok(())
}

fn absolute(path: PathBuf) -> PathBuf {
    path::absolute(&path).unwrap_or(path)
}

fn prepare(game: &Path, directory: &Path) -> io::Result<()> {
    if !game.is_dir() {
        return Err(io::Error::other("The game directory does not exist."));
    }
    fs::create_dir_all(game.join(".heph/replays"))?;
    fs::create_dir(directory)
}

fn write_report(report: &Report) -> io::Result<()> {
    let temporary = report.report_file.with_extension("tmp");
    let bytes = serde_json::to_vec_pretty(report)?;
    fs::write(&temporary, bytes)?;
    fs::rename(temporary, &report.report_file)
}
