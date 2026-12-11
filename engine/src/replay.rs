mod actions;
mod build;
mod consoles;
mod luau;
mod report;
mod session;
mod steps;
mod verdict;

use std::{
    any::Any,
    fs, io,
    panic::{self, AssertUnwindSafe},
    path::{self, Path, PathBuf},
    time::Instant,
};

use chrono::{SecondsFormat, Utc};

use crate::{
    forge, queue,
    scenario::{Action, Scenario},
};

use self::{
    build::Snapshot,
    session::{Opened, Session},
};
pub use report::{
    BuildProof, ConsoleProof, ExpectedResult, Observation, Reason, ReasonCode, Report, Screenshot,
    ScriptError, SlotUse, StepReport, StepState, Times, Verdict,
};

pub enum Progress<'a> {
    /// Another request holds the playtest slot, or stands ahead in the queue.
    Waiting(&'a queue::Status),
    Step(&'a StepReport),
}

/// A scenario path or bare name, the game project, and the session retention choice.
pub struct Request {
    pub scenario: PathBuf,
    pub game: PathBuf,
    pub keep: bool,
}

#[derive(Eq, Hash, PartialEq)]
pub(crate) struct KeptSession {
    game: PathBuf,
    pid: u32,
    opened: Opened,
}

impl KeptSession {
    pub(crate) fn close(self) -> Result<(), Box<dyn std::error::Error>> {
        let _slot = queue::acquire(
            &queue::home(),
            &queue::Request {
                label: "close disconnected MCP session".into(),
                dir: self.game.clone(),
                shared: true,
            },
            &mut |_| {},
        )?;
        if forge::guard(&self.game)? == Some(self.pid) {
            self.opened.close(&self.game)?;
        }
        Ok(())
    }
}

/// Replay one scenario synchronously and write its report. The replay holds the
/// machine's playtest slot from before it looks for Studio until Studio is closed or kept.
pub fn replay(request: Request, progress: impl FnMut(Progress<'_>)) -> Report {
    replay_with_session(request, progress).0
}

pub(crate) fn replay_with_session(
    request: Request,
    mut progress: impl FnMut(Progress<'_>),
) -> (Report, Option<KeptSession>) {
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
        utc: now.to_rfc3339_opts(SecondsFormat::AutoSi, true),
        verdict: Verdict::Inconclusive,
        reasons: Vec::new(),
        build: BuildProof::default(),
        session_started: false,
        session_kept: false,
        steps: Vec::new(),
        arrange_steps: 0,
        script_errors: Vec::new(),
        consoles: ConsoleProof::default(),
        screenshots: Vec::new(),
        slot: None,
        times: Times::default(),
        report_file: directory.join("report.json"),
    };
    let mut kept = None;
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
                let phase = Instant::now();
                let slot = queue::acquire(
                    &queue::home(),
                    &queue::Request {
                        label: format!("replay {}", report.scenario),
                        dir: report.game.clone(),
                        shared: true,
                    },
                    &mut |status| progress(Progress::Waiting(status)),
                );
                report.times.queue_ms = phase.elapsed().as_millis();
                match slot {
                    Ok(slot) => {
                        let taken_utc = stamp();
                        let mut session = Session::default();
                        // A panic must not skip the close below and leave Studio open.
                        let played = panic::catch_unwind(AssertUnwindSafe(|| {
                            play(&scenario, &mut report, &mut session, &slot, &mut progress)
                        }))
                        .unwrap_or_else(|panic| Err(internal_error(panic.as_ref())));
                        if let Err(reason) = played {
                            report.reasons.push(reason);
                        }
                        report.session_started = session.started;
                        report.session_kept = session.started && request.keep;
                        if report.session_kept {
                            kept = session.studio_pid.zip(session.opened).map(|(pid, opened)| {
                                KeptSession {
                                    game: report.game.clone(),
                                    pid,
                                    opened,
                                }
                            });
                        }
                        let phase = Instant::now();
                        if let Err(reason) = session.close(&report.game, request.keep) {
                            report.reasons.push(reason);
                        }
                        report.times.close_ms = phase.elapsed().as_millis();
                        report.slot = Some(SlotUse {
                            taken_utc,
                            released_utc: stamp(),
                        });
                        drop(slot);
                    }
                    Err(error) => report.reasons.push(Reason::new(
                        ReasonCode::QueueFailed,
                        format!("Cannot take the playtest slot. {error}"),
                    )),
                }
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
        progress(Progress::Step(step));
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
    (report, kept)
}

fn play(
    scenario: &Scenario,
    report: &mut Report,
    session: &mut Session,
    slot: &queue::Slot,
    progress: &mut impl FnMut(Progress<'_>),
) -> Result<(), Reason> {
    let phase = Instant::now();
    let opened = Session::tools().and_then(|mut studio| {
        session
            .open(&report.game, slot, &mut studio, &mut |wait| {
                let status = queue::Status {
                    holders: Vec::new(),
                    waiting: Vec::new(),
                    wait: Some(wait.clone()),
                };
                progress(Progress::Waiting(&status));
            })
            .map(|()| studio)
    });
    report.times.open_ms = phase.elapsed().as_millis();
    let mut studio = opened?;

    let phase = Instant::now();
    let snapshot = Snapshot::read(&report.game);
    report.times.build_proof_ms = phase.elapsed().as_millis();
    let snapshot = snapshot?;
    report.build = snapshot.describe()?;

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
                    steps::run(&mut studio, scenario, report, &mut |step| {
                        progress(Progress::Step(step))
                    });
                    report.times.steps_ms = phase.elapsed().as_millis();
                }
                Err(reason) => report.reasons.push(reason),
            }
            let phase = Instant::now();
            let read = consoles::read(&mut studio, log_window);
            report.consoles = read.proof;
            report.script_errors = read.errors;
            report.reasons.extend(read.reasons);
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

fn internal_error(panic: &(dyn Any + Send)) -> Reason {
    let message = panic
        .downcast_ref::<&str>()
        .copied()
        .or_else(|| panic.downcast_ref::<String>().map(String::as_str))
        .unwrap_or("The panic carried no message.");
    Reason::new(
        ReasonCode::SessionFailed,
        format!("The replay stopped on an internal error. {message}"),
    )
}

fn stamp() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Micros, true)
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_panic_becomes_a_reason_with_its_message() {
        let caught = panic::catch_unwind(|| panic!("step {} broke", 3)).unwrap_err();
        let reason = internal_error(caught.as_ref());
        assert_eq!(reason.code, ReasonCode::SessionFailed);
        assert!(
            reason.message.ends_with("step 3 broke"),
            "{}",
            reason.message
        );
    }
}
