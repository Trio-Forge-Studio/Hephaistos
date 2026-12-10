use std::{
    io::{self, Write},
    path::{Path, PathBuf},
    process::ExitCode,
};

use clap::{Parser, Subcommand};
use heph::scenario::{Action, Scenario, Step};
use serde::Serialize;

#[derive(Parser)]
#[command(version, about = "Validate Hephaistos replay scenarios")]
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
    let Cli {
        command: Command::Check { files },
        json,
    } = Cli::parse();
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
