use std::{
    fmt, io,
    path::Path,
    process::Command,
    thread,
    time::{Duration, Instant},
};

use serde::Deserialize;
use serde_json::Value;

#[derive(Debug, Deserialize)]
pub struct Error {
    pub code: String,
    pub message: String,
}

impl Error {
    fn new(code: &str, message: impl ToString) -> Self {
        Self {
            code: code.into(),
            message: message.to_string(),
        }
    }
}

impl fmt::Display for Error {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "{}: {}", self.code, self.message)
    }
}

impl std::error::Error for Error {}

#[derive(Deserialize)]
struct Reply {
    ok: bool,
    data: Option<Value>,
    error: Option<Error>,
}

#[derive(Deserialize)]
pub struct Status {
    pub services: Services,
    /// Forge names each session. heph tags the Studio of a session with this name.
    #[serde(rename = "sessionId", default)]
    pub session_id: Option<String>,
}

#[derive(Deserialize)]
pub struct Services {
    pub studio: StudioStatus,
    pub compiler: CompilerStatus,
}

#[derive(Deserialize)]
pub struct StudioStatus {
    pub status: String,
    pub origin: Option<String>,
    pub pid: Option<u32>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompilerStatus {
    pub last_build: Option<Build>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Build {
    pub errors: u64,
    pub started_at: String,
}

pub(crate) fn command(program: impl AsRef<std::ffi::OsStr>) -> Command {
    let mut command = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command
}

/// Run one Forge command in the game and return the data of its result.
pub fn run(game: &Path, args: &[&str]) -> Result<Value, Error> {
    let output = command("bun")
        .current_dir(game)
        .args(["x", "forge"])
        .args(args)
        .arg("--json")
        .output()
        .map_err(|error| Error::new("spawn_failed", error))?;
    let stdout = String::from_utf8_lossy(&output.stdout);
    let reply = stdout
        .lines()
        .rev()
        .filter_map(|line| serde_json::from_str::<Value>(line).ok())
        .find(|value| value["type"] == "result")
        .ok_or_else(|| {
            let stderr = String::from_utf8_lossy(&output.stderr);
            Error::new(
                "no_result",
                format!("forge returned {}. {}", output.status, stderr.trim()),
            )
        })?;
    let reply: Reply =
        serde_json::from_value(reply).map_err(|error| Error::new("invalid_result", error))?;
    if reply.ok {
        Ok(reply.data.unwrap_or(Value::Null))
    } else {
        Err(reply
            .error
            .unwrap_or_else(|| Error::new("missing_error", "forge did not describe the failure")))
    }
}

fn read_status(game: &Path, args: &[&str]) -> Result<Status, Error> {
    serde_json::from_value(run(game, args)?).map_err(|error| Error::new("invalid_status", error))
}

/// Read the state of this game's Forge session without starting anything.
pub fn status(game: &Path) -> Result<Option<Status>, Error> {
    match read_status(game, &["status"]) {
        Ok(status) => Ok(Some(status)),
        Err(error) if error.code == "not_running" => Ok(None),
        Err(error) => Err(error),
    }
}

pub(crate) fn fresh_status(game: &Path) -> Result<Status, Error> {
    read_status(game, &["status", "--wait"])
}

/// List matching Windows processes. Only CSV rows carry process IDs.
pub fn pids(image: &str) -> io::Result<Vec<u32>> {
    let output = command("tasklist")
        .args(["/FI", &format!("IMAGENAME eq {image}"), "/FO", "CSV", "/NH"])
        .output()?;
    if !output.status.success() {
        return Err(io::Error::other(format!(
            "tasklist returned {}",
            output.status
        )));
    }
    Ok(String::from_utf8_lossy(&output.stdout)
        .lines()
        .filter_map(|line| {
            let mut cells = line.strip_prefix('"')?.split("\",\"");
            let name = cells.next()?;
            if !name.eq_ignore_ascii_case(image) {
                return None;
            }
            cells.next()?.parse().ok()
        })
        .collect())
}

pub const STUDIO_IMAGE: &str = "RobloxStudioBeta.exe";

/// Return the Studio that this game's Forge session started, and refuse a Studio of this
/// game that Forge did not start. Studios of other games may run beside it.
pub fn guard(game: &Path) -> Result<Option<u32>, Error> {
    preflight(game).map(|(_, owned)| owned)
}

pub(crate) fn preflight(game: &Path) -> Result<(Option<Status>, Option<u32>), Error> {
    let session = status(game);
    let pids = pids(STUDIO_IMAGE).map_err(|error| Error::new("process_list_failed", error))?;
    let studio = session
        .as_ref()
        .ok()
        .and_then(|status| status.as_ref())
        .map(|status| &status.services.studio);
    let owned = studio
        .filter(|studio| studio.status == "open" && studio.origin.as_deref() == Some("forge"))
        .and_then(|studio| studio.pid)
        .filter(|pid| pids.contains(pid));
    // Forge found the place of this game open in a Studio that it did not start.
    if studio.is_some_and(|studio| studio.origin.as_deref() == Some("found")) {
        let reported = studio.and_then(|studio| studio.pid);
        return Err(Error::new(
            "foreign-studio",
            format!(
                "Forge found this game open in Studio PID {reported:?}, which it did not start. Running Studio PIDs are {pids:?}."
            ),
        ));
    }
    Ok((session?, owned))
}

/// Stop the game's Forge session and wait for its Studio process to exit.
pub fn down(game: &Path) -> Result<(), Error> {
    let owned = guard(game)?;
    wait_closed(owned, run(game, &["down"]))
}

/// Close the Studio of the game's Forge session and wait for its process to exit.
/// The compiler of the session keeps running.
pub fn stop(game: &Path) -> Result<(), Error> {
    match guard(game)? {
        Some(pid) => wait_closed(Some(pid), run(game, &["stop"])),
        None => Ok(()),
    }
}

fn wait_closed(owned: Option<u32>, stopped: Result<Value, Error>) -> Result<(), Error> {
    let start = Instant::now();
    loop {
        let pids = pids(STUDIO_IMAGE).map_err(|error| Error::new("process_list_failed", error))?;
        if !owned.is_some_and(|pid| pids.contains(&pid)) {
            return match stopped {
                Err(error) if error.code != "not_running" => Err(error),
                _ => Ok(()),
            };
        }
        if start.elapsed() >= Duration::from_secs(30) {
            return Err(Error::new(
                "studio-did-not-close",
                format!("Studio PID {owned:?} still runs 30 seconds after Forge closed it."),
            ));
        }
        thread::sleep(Duration::from_millis(250));
    }
}
