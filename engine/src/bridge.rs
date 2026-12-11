//! The bridge between heph and every Studio of the machine.
//!
//! The Studio plugin of robloxstudio-mcp connects to one port. The first robloxstudio-mcp
//! server takes that port, and each later server forwards its calls to it. When the first
//! server stops, the others lose their calls until one of them takes the port and every
//! plugin connects again, which took 3.5 s on 11 December 2026. A replay that started a
//! playtest through it in that time would end INCONCLUSIVE.
//!
//! So heph starts one `heph bridge` in the background. It owns the port for as long as
//! the playtest queue is busy, and stops after ten idle minutes. Each replay starts its own
//! robloxstudio-mcp as before, and that server forwards to the bridge.

use std::{
    env, fs, io,
    net::{SocketAddr, TcpStream},
    path::{Path, PathBuf},
    process::Stdio,
    thread,
    time::{Duration, Instant},
};

use crate::{forge::command, queue};

const DEFAULT_PORT: u16 = 58741;
const IDLE: Duration = Duration::from_secs(600);
const CHECK: Duration = Duration::from_secs(5);
const START: Duration = Duration::from_secs(15);

/// The entry file of the robloxstudio-mcp version fixed in `engine/package.json`.
pub fn entry() -> io::Result<PathBuf> {
    let entry = env::var_os("HEPH_STUDIO_MCP")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .join("node_modules/@chrrxs/robloxstudio-mcp/dist/index.js")
        });
    if entry.is_file() {
        Ok(entry)
    } else {
        Err(io::Error::other(format!(
            "Cannot find robloxstudio-mcp at {}. Run bun install in engine/.",
            entry.display()
        )))
    }
}

fn port() -> u16 {
    env::var("ROBLOX_STUDIO_PORT")
        .ok()
        .and_then(|port| port.trim().parse().ok())
        .unwrap_or(DEFAULT_PORT)
}

/// Whether a robloxstudio-mcp server owns the port of the plugins.
pub fn listening() -> bool {
    let address = SocketAddr::from(([127, 0, 0, 1], port()));
    TcpStream::connect_timeout(&address, Duration::from_millis(300)).is_ok()
}

/// Start `heph bridge` unless a server owns the port, and wait until one does. A bridge
/// that does not start leaves each replay with its own server, as before parallel Studios.
pub fn ensure() -> bool {
    if listening() {
        return true;
    }
    let Some(heph) = heph_executable() else {
        return false;
    };
    let dir = queue::home().join("bridge");
    // Replays that start together start one bridge: the others wait here and then find it.
    let Ok(lock) = fs::create_dir_all(&dir)
        .and_then(|()| queue::open_lock(&queue::home().join("bridge.lock")))
    else {
        return false;
    };
    if lock.lock().is_err() {
        return false;
    }
    if listening() {
        return true;
    }
    // A running executable cannot be replaced on Windows, so the bridge runs from a copy
    // and a build of heph never waits for it.
    let heph = staged(&dir, &heph).unwrap_or(heph);
    if spawn_detached(&heph, &dir).is_err() {
        return false;
    }
    let started = Instant::now();
    while started.elapsed() < START {
        if listening() {
            return true;
        }
        thread::sleep(Duration::from_millis(100));
    }
    false
}

/// `heph` itself, or the `heph` built next to another binary of this crate such as `accept`.
fn heph_executable() -> Option<PathBuf> {
    let current = env::current_exe().ok()?;
    if current
        .file_stem()
        .is_some_and(|stem| stem.eq_ignore_ascii_case("heph"))
    {
        return Some(current);
    }
    let sibling = current.with_file_name(format!("heph{}", env::consts::EXE_SUFFIX));
    sibling.is_file().then_some(sibling)
}

/// Copy heph into the bridge folder of the queue home, and remove the copies of bridges
/// that ended. A copy that runs cannot be removed, so it stays. The caller holds the lock
/// of the bridge, so no other replay is about to start a copy.
fn staged(dir: &Path, heph: &Path) -> io::Result<PathBuf> {
    for item in fs::read_dir(dir)? {
        let _ = fs::remove_file(item?.path());
    }
    let copy = dir.join(format!(
        "heph-bridge-{}{}",
        std::process::id(),
        env::consts::EXE_SUFFIX
    ));
    fs::copy(heph, &copy)?;
    Ok(copy)
}

/// Start the bridge in `dir`. A process keeps its working folder from being removed, so
/// the bridge must not keep the folder of the replay that started it.
fn spawn_detached(heph: &Path, dir: &Path) -> io::Result<()> {
    #[cfg(windows)]
    {
        const DETACHED_PROCESS: u32 = 0x0000_0008;
        const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
        const CREATE_BREAKAWAY_FROM_JOB: u32 = 0x0100_0000;
        // A job that forbids breakaway refuses the first start. The bridge then ends with
        // that job, and the next replay starts another one.
        detached::spawn(
            heph,
            dir,
            DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP | CREATE_BREAKAWAY_FROM_JOB,
        )
        .or_else(|_| detached::spawn(heph, dir, DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP))
    }
    #[cfg(not(windows))]
    {
        std::process::Command::new(heph)
            .arg("bridge")
            .current_dir(dir)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map(drop)
    }
}

/// `CreateProcessW` without handle inheritance. Rust starts every child with each
/// inheritable handle of its parent, and a parent such as `accept` passes the output pipe
/// of whoever runs it down to heph that way. A bridge that kept that pipe would make its
/// reader wait ten minutes for the end of the output.
#[cfg(windows)]
mod detached {
    use std::{
        ffi::{OsStr, c_void},
        io,
        os::windows::ffi::OsStrExt,
        path::Path,
        ptr,
    };

    #[repr(C)]
    struct StartupInfo {
        cb: u32,
        reserved: *mut u16,
        desktop: *mut u16,
        title: *mut u16,
        x: u32,
        y: u32,
        x_size: u32,
        y_size: u32,
        x_count_chars: u32,
        y_count_chars: u32,
        fill_attribute: u32,
        flags: u32,
        show_window: u16,
        reserved2_size: u16,
        reserved2: *mut u8,
        std_input: *mut c_void,
        std_output: *mut c_void,
        std_error: *mut c_void,
    }

    #[repr(C)]
    struct ProcessInformation {
        process: *mut c_void,
        thread: *mut c_void,
        process_id: u32,
        thread_id: u32,
    }

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn CreateProcessW(
            application: *const u16,
            command_line: *mut u16,
            process_attributes: *const c_void,
            thread_attributes: *const c_void,
            inherit_handles: i32,
            flags: u32,
            environment: *const c_void,
            directory: *const u16,
            startup: *const StartupInfo,
            information: *mut ProcessInformation,
        ) -> i32;
        fn CloseHandle(handle: *mut c_void) -> i32;
    }

    fn wide(text: &OsStr) -> Vec<u16> {
        text.encode_wide().chain(Some(0)).collect()
    }

    pub(super) fn spawn(heph: &Path, dir: &Path, flags: u32) -> io::Result<()> {
        let application = wide(heph.as_os_str());
        // A Windows path holds no quote, so quoting it is enough.
        let mut line = OsStr::new("\"").to_os_string();
        line.push(heph.as_os_str());
        line.push("\" bridge");
        let mut line = wide(&line);
        let directory = wide(dir.as_os_str());
        // SAFETY: zero is a valid value for every field of both structs: null pointers,
        // null handles and zero numbers.
        let mut startup: StartupInfo = unsafe { std::mem::zeroed() };
        startup.cb = size_of::<StartupInfo>() as u32;
        // SAFETY: as above.
        let mut information: ProcessInformation = unsafe { std::mem::zeroed() };
        // SAFETY: the strings are NUL-terminated UTF-16 that live across the call, the
        // command line is writable as the API requires, a null environment means the
        // environment of this process, and both structs are valid for the call.
        let created = unsafe {
            CreateProcessW(
                application.as_ptr(),
                line.as_mut_ptr(),
                ptr::null(),
                ptr::null(),
                0,
                flags,
                ptr::null(),
                directory.as_ptr(),
                &startup,
                &mut information,
            )
        };
        if created == 0 {
            return Err(io::Error::last_os_error());
        }
        // SAFETY: CreateProcessW succeeded, so both handles are open and owned here.
        unsafe {
            CloseHandle(information.thread);
            CloseHandle(information.process);
        }
        Ok(())
    }
}

/// Run the bridge until the queue has been idle for ten minutes. It returns at once when
/// another server owns the port.
pub fn serve() -> io::Result<()> {
    let mut server = command("node")
        .arg(entry()?)
        .env("ROBLOX_STUDIO_REQUIRE_PRIMARY", "1")
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()?;
    // The server serves MCP on stdin too, and stops when stdin closes. The bridge keeps it open.
    let _input = server.stdin.take();
    let home = queue::home();
    let mut idle_since = Instant::now();
    loop {
        thread::sleep(CHECK);
        if server.try_wait()?.is_some() {
            return Ok(());
        }
        let busy = queue::status(&home)
            .map(|status| !status.holders.is_empty() || !status.waiting.is_empty())
            .unwrap_or(true);
        if busy {
            idle_since = Instant::now();
        } else if idle_since.elapsed() >= IDLE {
            let _ = server.kill();
            let _ = server.wait();
            return Ok(());
        }
    }
}
