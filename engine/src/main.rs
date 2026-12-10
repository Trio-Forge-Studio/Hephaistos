use std::{
    io::{self, Write},
    path::{Path, PathBuf},
    process::ExitCode,
};

use clap::{Parser, Subcommand};
use heph::{
    replay::{self, Progress, Request},
    scenario::{Action, Scenario, Step},
};
use serde::Serialize;

mod queue_cli;

#[derive(Parser)]
#[command(version, about = "Validate and replay Hephaistos scenarios")]
struct Cli {
    #[command(subcommand)]
    command: Command,
    #[arg(long, global = true, help = "Print one JSON report")]
    json: bool,
}

#[derive(Subcommand)]
enum Command {
    /// Validate one or more scenario files.
    Check {
        #[arg(required = true, value_name = "FILE")]
        files: Vec<PathBuf>,
    },
    /// Replay one scenario in Roblox Studio.
    Replay {
        #[arg(value_name = "SCENARIO")]
        scenario: PathBuf,
        #[arg(long, default_value = ".", value_name = "DIR")]
        game: PathBuf,
        #[arg(long)]
        keep: bool,
    },
    /// Share the machine's playtest slot.
    Queue {
        #[command(subcommand)]
        command: queue_cli::QueueCommand,
    },
}

#[derive(Serialize)]
struct CheckReport {
    files: Vec<FileReport>,
}

#[derive(Serialize)]
struct FileReport {
    file: String,
    #[serde(flatten)]
    result: FileResult,
}

#[derive(Serialize)]
#[serde(untagged)]
enum FileResult {
    Valid {
        name: String,
        summary: String,
        steps: Vec<StepReport>,
    },
    Invalid {
        problems: Vec<String>,
    },
}

#[derive(Serialize)]
struct StepReport {
    id: String,
    action: Option<&'static str>,
    wait_for: usize,
    expect: usize,
    save: Vec<String>,
}

fn main() -> ExitCode {
    let Cli { command, json } = Cli::parse();
    match command {
        Command::Check { files } => check(files, json),
        Command::Replay {
            scenario,
            game,
            keep,
        } => run_replay(
            Request {
                scenario,
                game,
                keep,
            },
            json,
        ),
        Command::Queue { command } => queue_cli::dispatch(command, json),
    }
}

fn check(files: Vec<PathBuf>, json: bool) -> ExitCode {
    let report = CheckReport {
        files: files.iter().map(|path| FileReport::check(path)).collect(),
    };
    let mut stdout = io::stdout().lock();
    let mut stderr = io::stderr().lock();
    if let Err(error) = report.write(json, &mut stdout, &mut stderr) {
        let _ = writeln!(stderr, "Cannot write the check report. {error}");
        return ExitCode::from(2);
    }
    if report
        .files
        .iter()
        .any(|file| matches!(file.result, FileResult::Invalid { .. }))
    {
        return ExitCode::from(2);
    }
    ExitCode::SUCCESS
}

fn run_replay(request: Request, json: bool) -> ExitCode {
    fn line(progress: Progress<'_>, mut output: impl Write) {
        let _ = match progress {
            Progress::Waiting(status) => match &status.holder {
                Some(holder) => writeln!(
                    output,
                    "waiting for the playtest slot, held by {:?} (pid {})",
                    holder.label, holder.pid
                ),
                None => writeln!(output, "waiting for the playtest slot"),
            },
            Progress::Step(step) => {
                let note = step
                    .note
                    .as_deref()
                    .unwrap_or_default()
                    .replace(['\r', '\n'], " ");
                writeln!(output, "{} {} ({} ms) {note}", step.state, step.id, step.ms)
            }
        };
    }
    let report = replay::replay(request, |progress| {
        if json {
            line(progress, io::stderr().lock());
        } else {
            line(progress, io::stdout().lock());
        }
    });
    let mut stdout = io::stdout().lock();
    let written = if json {
        serde_json::to_writer(&mut stdout, &report)
            .map_err(io::Error::from)
            .and_then(|()| writeln!(stdout))
    } else {
        (|| {
            writeln!(stdout, "{} {}", report.verdict, report.scenario)?;
            for reason in &report.reasons {
                writeln!(stdout, "  {}", reason.message)?;
            }
            let time = &report.times;
            writeln!(
                stdout,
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
            writeln!(stdout, "Report at {}", report.report_file.display())
        })()
    };
    if let Err(error) = written {
        let _ = writeln!(io::stderr(), "Cannot print the replay report. {error}");
        return ExitCode::from(2);
    }
    ExitCode::from(report.verdict.exit_code())
}

impl CheckReport {
    fn write(
        &self,
        json: bool,
        stdout: &mut impl Write,
        stderr: &mut impl Write,
    ) -> io::Result<()> {
        if json {
            serde_json::to_writer(&mut *stdout, self)?;
            return writeln!(stdout);
        }
        for file in &self.files {
            match &file.result {
                FileResult::Valid { name, steps, .. } => {
                    let arrange_count = steps
                        .iter()
                        .filter(|step| step.action == Some("arrange"))
                        .count();
                    let step_count = steps.len();
                    writeln!(
                        stdout,
                        "{name}: {step_count} steps, {arrange_count} arrange steps"
                    )?;
                }
                FileResult::Invalid { problems } => {
                    for problem in problems {
                        writeln!(stderr, "{}: {problem}", file.file)?;
                    }
                }
            }
        }
        Ok(())
    }
}

impl FileReport {
    fn check(path: &Path) -> Self {
        let result = match Scenario::load(path) {
            Ok(scenario) => FileResult::Valid {
                name: scenario.name,
                summary: scenario.summary,
                steps: scenario.steps.into_iter().map(StepReport::from).collect(),
            },
            Err(error) => FileResult::Invalid {
                problems: error.problems().to_vec(),
            },
        };
        Self {
            file: path.to_string_lossy().into_owned(),
            result,
        }
    }
}

impl From<Step> for StepReport {
    fn from(step: Step) -> Self {
        let action = match step.action {
            Some(Action::Goto { .. }) => Some("goto"),
            Some(Action::Click { .. }) => Some("click"),
            Some(Action::Press { .. }) => Some("press"),
            Some(Action::Prompt { .. }) => Some("prompt"),
            Some(Action::Arrange { .. }) => Some("arrange"),
            Some(Action::Screenshot { .. }) => Some("screenshot"),
            None => None,
        };
        Self {
            id: step.id.to_string(),
            action,
            wait_for: step.wait_for.len(),
            expect: step.expect.len(),
            save: step.save.into_iter().map(|save| save.name).collect(),
        }
    }
}
