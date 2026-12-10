use std::{
    env,
    ffi::OsString,
    io::{self, Write},
    path::Path,
    process::{self, Command, ExitStatus},
    time::SystemTime,
};

use clap::Subcommand;
use heph::queue::{self, Entry, Request, Status};
use serde::Serialize;

#[derive(Subcommand)]
pub(crate) enum QueueCommand {
    /// Show the holder and waiting requests.
    Status,
    /// Run a command while holding the playtest slot.
    Run {
        #[arg(long)]
        label: Option<String>,
        #[arg(last = true, required = true, num_args = 1.., value_name = "COMMAND")]
        command: Vec<OsString>,
    },
}

#[derive(Serialize)]
struct StatusReport<'a> {
    holder: Option<EntryReport<'a>>,
    waiting: Vec<EntryReport<'a>>,
}

#[derive(Serialize)]
struct EntryReport<'a> {
    pid: u32,
    label: &'a str,
    dir: &'a Path,
    age_ms: u128,
}

pub(crate) fn dispatch(command: QueueCommand, json: bool) -> ! {
    let home = queue::home();
    let result = match command {
        QueueCommand::Status => queue::status(&home)
            .and_then(|status| write_status(&status, json, &mut io::stdout().lock()))
            .map(|()| 0),
        QueueCommand::Run { label, command } => run(&home, label, &command),
    };
    match result {
        Ok(code) => process::exit(code),
        Err(error) => {
            let _ = writeln!(io::stderr().lock(), "Queue error. {error}");
            process::exit(2);
        }
    }
}

fn run(home: &Path, label: Option<String>, command: &[OsString]) -> io::Result<i32> {
    let [program, args @ ..] = command else {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Missing command",
        ));
    };
    let request = Request {
        label: label.unwrap_or_else(|| program.to_string_lossy().into_owned()),
        dir: env::current_dir()?,
    };
    let mut reported_wait = false;
    let slot = queue::acquire(home, &request, &mut |status| {
        if !reported_wait && let Some(holder) = &status.holder {
            let _ = writeln!(
                io::stderr().lock(),
                "Waiting for {:?} (pid {}) to release the playtest slot.",
                holder.label,
                holder.pid
            );
            reported_wait = true;
        }
    })?;
    let result = Command::new(program).args(args).status();
    drop(slot);
    result.map(exit_code)
}

fn exit_code(status: ExitStatus) -> i32 {
    #[cfg(unix)]
    {
        use std::os::unix::process::ExitStatusExt;
        status
            .code()
            .or_else(|| status.signal().map(|signal| 128 + signal))
            .unwrap_or(1)
    }
    #[cfg(not(unix))]
    {
        status.code().unwrap_or(1)
    }
}

fn write_status(status: &Status, json: bool, output: &mut impl Write) -> io::Result<()> {
    let now = SystemTime::now();
    let report = StatusReport {
        holder: status
            .holder
            .as_ref()
            .map(|entry| EntryReport::new(entry, now)),
        waiting: status
            .waiting
            .iter()
            .map(|entry| EntryReport::new(entry, now))
            .collect(),
    };
    if json {
        serde_json::to_writer(&mut *output, &report)?;
        return writeln!(output);
    }
    if let Some(holder) = &report.holder {
        holder.write("Holder", output)?;
    } else {
        writeln!(output, "The playtest slot is free.")?;
    }
    for entry in &report.waiting {
        entry.write("Waiting", output)?;
    }
    Ok(())
}

impl<'a> EntryReport<'a> {
    fn new(entry: &'a Entry, now: SystemTime) -> Self {
        Self {
            pid: entry.pid,
            label: &entry.label,
            dir: &entry.dir,
            age_ms: now
                .duration_since(entry.since)
                .unwrap_or_default()
                .as_millis(),
        }
    }

    fn write(&self, role: &str, output: &mut impl Write) -> io::Result<()> {
        writeln!(
            output,
            "{role} {:?} (pid {}, {}, age {} ms)",
            self.label,
            self.pid,
            self.dir.display(),
            self.age_ms
        )
    }
}
