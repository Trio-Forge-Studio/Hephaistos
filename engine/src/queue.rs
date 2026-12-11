use std::{
    env,
    fs::{self, File, TryLockError},
    io,
    path::{Path, PathBuf},
    thread,
    time::{Duration, Instant, SystemTime},
};

use serde::{Deserialize, Serialize, de::DeserializeOwned};

const POLL_INTERVAL: Duration = Duration::from_millis(200);

/// How long a Studio launch may stay invisible after the holder that began it died.
/// A cold `forge up --studio` returned in 20 to 23 s in the acceptance runs, and Studio
/// runs before it returns. The grace is five times the longest of these.
const LAUNCH_GRACE: Duration = Duration::from_secs(120);

/// What one more Studio in a playtest takes from the available memory. Trial E4 measured
/// 3.2 to 3.4 GB on 11 December 2026, with the rbx-forge session of the game.
const STUDIO_MB: u64 = 3_500;

/// The memory that stays free for the system and the agents after one more Studio starts.
const RESERVE_MB: u64 = 1_500;

/// A Studio reaches the memory of a playtest within this time after its replay takes a slot.
/// Until then the queue counts the memory that it will still take.
const WARMUP: Duration = Duration::from_secs(90);

/// The most Studios that run at once, whatever the memory.
const MAX_STUDIOS: usize = 4;

/// A request for a slot. A shared request runs beside shared requests of other directories,
/// as memory allows. An exclusive request runs alone on the machine.
pub struct Request {
    pub label: String,
    pub dir: PathBuf,
    pub shared: bool,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct Entry {
    pub pid: u32,
    pub label: String,
    pub dir: PathBuf,
    pub since: SystemTime,
    /// A heph before parallel Studios writes no such field, so its requests are exclusive.
    #[serde(default)]
    pub shared: bool,
}

/// Why a request waits.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Wait {
    /// An exclusive request holds the machine.
    Exclusive(Entry),
    /// This exclusive request waits until no request holds a slot.
    Held(Entry),
    /// A request of the same directory holds a slot. One Forge session runs per directory.
    SameDirectory(Entry),
    /// An older request goes first.
    Ahead(Entry),
    /// Every slot is taken.
    Full { max: usize },
    /// The available memory does not cover one more Studio.
    Memory {
        available_mb: Option<u64>,
        needed_mb: u64,
    },
    /// A holder that ended left an unfinished Studio launch, which can still open a Studio.
    Launch(Entry),
}

impl Wait {
    /// The part of the wait that a person cares about, so that a change of memory alone
    /// does not report the wait again.
    pub fn key(&self) -> (u8, u32) {
        match self {
            Self::Exclusive(entry) => (0, entry.pid),
            Self::Held(entry) => (1, entry.pid),
            Self::SameDirectory(entry) => (2, entry.pid),
            Self::Ahead(entry) => (3, entry.pid),
            Self::Full { .. } => (4, 0),
            Self::Memory { .. } => (5, 0),
            Self::Launch(entry) => (6, entry.pid),
        }
    }
}

impl std::fmt::Display for Wait {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Exclusive(entry) => write!(
                formatter,
                "{:?} (pid {}) holds the machine alone",
                entry.label, entry.pid
            ),
            Self::Held(entry) => write!(
                formatter,
                "this request runs alone and waits for {:?} (pid {})",
                entry.label, entry.pid
            ),
            Self::SameDirectory(entry) => write!(
                formatter,
                "{:?} (pid {}) plays the same game",
                entry.label, entry.pid
            ),
            Self::Ahead(entry) => write!(
                formatter,
                "{:?} (pid {}) arrived first",
                entry.label, entry.pid
            ),
            Self::Full { max } => write!(formatter, "{max} Studios run, the most allowed"),
            Self::Memory {
                available_mb: Some(available),
                needed_mb,
            } => write!(
                formatter,
                "{available} MB of memory is available and one more Studio needs {needed_mb} MB"
            ),
            Self::Memory {
                available_mb: None,
                needed_mb,
            } => write!(
                formatter,
                "the available memory is unknown and one more Studio needs {needed_mb} MB"
            ),
            Self::Launch(entry) => write!(
                formatter,
                "{:?} (pid {}) may still open a Studio",
                entry.label, entry.pid
            ),
        }
    }
}

#[derive(Debug)]
pub struct Status {
    pub holders: Vec<Entry>,
    pub waiting: Vec<Entry>,
    /// Why this request waits. A status that nobody requested has none.
    pub wait: Option<Wait>,
}

/// How many Studios may run at once.
#[derive(Clone, Copy, Debug)]
pub struct Policy {
    pub max_studios: usize,
    pub studio_mb: u64,
    pub reserve_mb: u64,
    pub warmup: Duration,
}

impl Policy {
    /// The defaults, changed by `HEPH_MAX_STUDIOS`, `HEPH_STUDIO_MB` and `HEPH_RESERVE_MB`.
    pub fn from_env() -> Self {
        fn number<T: std::str::FromStr>(name: &str) -> Option<T> {
            env::var(name).ok()?.trim().parse().ok()
        }
        Self {
            max_studios: number("HEPH_MAX_STUDIOS").unwrap_or(MAX_STUDIOS).max(1),
            studio_mb: number("HEPH_STUDIO_MB").unwrap_or(STUDIO_MB),
            reserve_mb: number("HEPH_RESERVE_MB").unwrap_or(RESERVE_MB),
            warmup: WARMUP,
        }
    }
}

pub struct Slot {
    waited: Duration,
    entry: Entry,
    ticket: Ticket,
}

/// The right to start one Studio. Launches run one at a time, so that a replay can tell
/// its own Studio from the others: it is the one Studio that appears during its launch.
pub struct Launch {
    queue: Queue,
    lock: Option<File>,
}

struct Ticket {
    queue: Queue,
    name: String,
    path: PathBuf,
    lock: Option<File>,
    held: bool,
    /// The machine-wide lock of an exclusive holder. A heph before parallel Studios takes
    /// the same lock for each replay, so both versions exclude each other.
    slot: Option<File>,
}

/// The record of a request that holds a slot.
#[derive(Deserialize, Serialize)]
struct Holder {
    ticket: String,
    #[serde(flatten)]
    entry: Entry,
    #[serde(default = "SystemTime::now")]
    taken: SystemTime,
}

struct Held {
    entry: Entry,
    taken: SystemTime,
}

/// The queue as one request sees it.
struct View {
    /// Live requests that hold no slot, in order of arrival, with their ticket names.
    waiting: Vec<(String, Entry)>,
    holders: Vec<Held>,
    /// A holder of the machine-wide lock that left no record of its own, such as a heph
    /// before parallel Studios.
    legacy: Option<Entry>,
}

struct Queue {
    dir: PathBuf,
    tickets: PathBuf,
    holders: PathBuf,
}

pub fn home() -> PathBuf {
    if let Some(home) = env::var_os("HEPH_HOME").filter(|path| !path.is_empty()) {
        return home.into();
    }
    let local = env::var_os("LOCALAPPDATA")
        .filter(|path| !path.is_empty())
        .map_or_else(env::temp_dir, PathBuf::from);
    local.join("heph")
}

pub fn acquire(
    home: &Path,
    request: &Request,
    on_wait: &mut dyn FnMut(&Status),
) -> io::Result<Slot> {
    acquire_with(
        home,
        request,
        on_wait,
        &Policy::from_env(),
        &mut available_mb,
    )
}

fn acquire_with(
    home: &Path,
    request: &Request,
    on_wait: &mut dyn FnMut(&Status),
    policy: &Policy,
    memory: &mut dyn FnMut() -> Option<u64>,
) -> io::Result<Slot> {
    let started = Instant::now();
    let entry = Entry {
        pid: std::process::id(),
        label: request.label.clone(),
        dir: request.dir.clone(),
        since: SystemTime::now(),
        shared: request.shared,
    };
    let mut ticket = Queue::open(home)?.publish(&entry)?;
    let mut last_wait = None;
    loop {
        let status = {
            let queue = &ticket.queue;
            let _updates = queue.lock_updates()?;
            let view = queue.view()?;
            let mut decision = decide(
                &ticket.name,
                &entry,
                &view,
                policy,
                SystemTime::now(),
                memory,
            );
            if decision.is_ok() && !entry.shared {
                let lock = open_lock(&queue.slot())?;
                if try_lock(&lock)? {
                    let legacy = Holder {
                        ticket: ticket.name.clone(),
                        entry: entry.clone(),
                        taken: SystemTime::now(),
                    };
                    queue.write_json(&queue.dir.join("holder.json"), &legacy)?;
                    ticket.slot = Some(lock);
                } else {
                    decision = Err(Wait::Exclusive(unknown_holder()));
                }
            }
            match decision {
                Ok(()) => {
                    let holder = Holder {
                        ticket: ticket.name.clone(),
                        entry: entry.clone(),
                        taken: SystemTime::now(),
                    };
                    queue.write_json(&queue.holder(&ticket.name), &holder)?;
                    ticket.held = true;
                    break;
                }
                Err(wait) => view.status(Some(wait)),
            }
        };
        // A new cause or a new place in the queue is news. A change of memory alone is not.
        let key = (status.wait.as_ref().map(Wait::key), status.waiting.len());
        if last_wait != Some(key) {
            on_wait(&status);
            last_wait = Some(key);
        }
        thread::sleep(POLL_INTERVAL);
    }
    Ok(Slot {
        waited: started.elapsed(),
        entry,
        ticket,
    })
}

/// Decide whether the request `me`, published as the ticket `me_name`, takes a slot now.
fn decide(
    me_name: &str,
    me: &Entry,
    view: &View,
    policy: &Policy,
    now: SystemTime,
    memory: &mut dyn FnMut() -> Option<u64>,
) -> Result<(), Wait> {
    if let Some(entry) = &view.legacy {
        return Err(Wait::Exclusive(entry.clone()));
    }
    if let Some(held) = view.holders.iter().find(|held| !held.entry.shared) {
        return Err(Wait::Exclusive(held.entry.clone()));
    }
    let mut older = view
        .waiting
        .iter()
        .take_while(|(name, _)| name.as_str() < me_name)
        .map(|(_, entry)| entry);
    if !me.shared {
        if let Some(held) = view.holders.first() {
            return Err(Wait::Held(held.entry.clone()));
        }
        return match older.next() {
            Some(entry) => Err(Wait::Ahead(entry.clone())),
            None => Ok(()),
        };
    }
    let holds = |dir: &Path| {
        view.holders
            .iter()
            .find(|held| same_dir(&held.entry.dir, dir))
    };
    if let Some(held) = holds(&me.dir) {
        return Err(Wait::SameDirectory(held.entry.clone()));
    }
    // An older request goes first, unless a holder of its own directory blocks it.
    if let Some(entry) = older.find(|entry| !entry.shared || holds(&entry.dir).is_none()) {
        return Err(Wait::Ahead(entry.clone()));
    }
    if view.holders.is_empty() {
        return Ok(());
    }
    if view.holders.len() >= policy.max_studios {
        return Err(Wait::Full {
            max: policy.max_studios,
        });
    }
    let warming = view
        .holders
        .iter()
        .filter(|held| {
            now.duration_since(held.taken)
                .map_or(true, |age| age < policy.warmup)
        })
        .count() as u64;
    let needed_mb = policy.studio_mb * (1 + warming) + policy.reserve_mb;
    let available_mb = memory();
    if available_mb.is_some_and(|available| available >= needed_mb) {
        Ok(())
    } else {
        Err(Wait::Memory {
            available_mb,
            needed_mb,
        })
    }
}

pub fn status(home: &Path) -> io::Result<Status> {
    let queue = Queue::open(home)?;
    let _updates = queue.lock_updates()?;
    Ok(queue.view()?.status(None))
}

impl Slot {
    pub fn waited(&self) -> Duration {
        self.waited
    }

    /// Wait for the right to start one Studio. The launch record outlives a holder that
    /// dies, and it then delays the next launch of another directory. See `LAUNCH_GRACE`.
    pub fn launch(&self, on_wait: &mut dyn FnMut(&Wait)) -> io::Result<Launch> {
        self.launch_after(on_wait, LAUNCH_GRACE)
    }

    fn launch_after(&self, on_wait: &mut dyn FnMut(&Wait), grace: Duration) -> io::Result<Launch> {
        let queue = Queue::open(&self.ticket.queue.home())?;
        let lock = open_lock(&queue.dir.join("launching.lock"))?;
        let mut announced = None;
        loop {
            let wait = if try_lock(&lock)? {
                let _updates = queue.lock_updates()?;
                let stale = read_json::<Entry>(&queue.launch())?.filter(|launch| {
                    !same_dir(&launch.dir, &self.entry.dir)
                        && launch.since.elapsed().is_ok_and(|age| age < grace)
                });
                match stale {
                    Some(launch) => {
                        lock.unlock()?;
                        Wait::Launch(launch)
                    }
                    None => {
                        let record = Entry {
                            label: format!("Studio launch of {}", self.entry.label),
                            since: SystemTime::now(),
                            ..self.entry.clone()
                        };
                        queue.write_json(&queue.launch(), &record)?;
                        return Ok(Launch {
                            queue,
                            lock: Some(lock),
                        });
                    }
                }
            } else {
                // Read under the update lock. A file that another process deletes while this
                // one reads it stays pending deletion, and Windows refuses its name meanwhile.
                let _updates = queue.lock_updates()?;
                let launching = read_json::<Entry>(&queue.launch())?;
                // The launch that holds the lock writes its record a moment after.
                Wait::Launch(launching.unwrap_or_else(|| Entry {
                    label: "a Studio launch that is starting".into(),
                    ..unknown_holder()
                }))
            };
            if announced.as_ref() != Some(&wait.key()) {
                on_wait(&wait);
                announced = Some(wait.key());
            }
            thread::sleep(POLL_INTERVAL);
        }
    }
}

impl Drop for Launch {
    /// Remove the record once the Studio process runs or the launch failed. A record that
    /// stays costs the next launch of another directory one grace period at most.
    fn drop(&mut self) {
        if let Ok(_updates) = self.queue.lock_updates() {
            let _ = remove_if_exists(&self.queue.launch());
        }
        drop(self.lock.take());
    }
}

impl Drop for Ticket {
    fn drop(&mut self) {
        let Ok(_updates) = self.queue.lock_updates() else {
            return;
        };
        if self.held {
            let _ = remove_if_exists(&self.queue.holder(&self.name));
        }
        if self.slot.is_some() {
            let _ = remove_if_exists(&self.queue.dir.join("holder.json"));
        }
        drop(self.lock.take());
        let _ = remove_ticket(&self.path);
        drop(self.slot.take());
    }
}

impl View {
    fn status(&self, wait: Option<Wait>) -> Status {
        Status {
            holders: self
                .legacy
                .iter()
                .cloned()
                .chain(self.holders.iter().map(|held| held.entry.clone()))
                .collect(),
            waiting: self
                .waiting
                .iter()
                .map(|(_, entry)| entry.clone())
                .collect(),
            wait,
        }
    }
}

impl Queue {
    fn open(home: &Path) -> io::Result<Self> {
        let dir = home.join("queue");
        let tickets = dir.join("tickets");
        let holders = dir.join("holders");
        fs::create_dir_all(&tickets)?;
        fs::create_dir_all(&holders)?;
        Ok(Self {
            dir,
            tickets,
            holders,
        })
    }

    fn home(&self) -> PathBuf {
        self.dir
            .parent()
            .map_or_else(|| self.dir.clone(), Path::to_path_buf)
    }

    fn launch(&self) -> PathBuf {
        self.dir.join("launch.json")
    }

    fn slot(&self) -> PathBuf {
        self.dir.join("slot.lock")
    }

    fn holder(&self, ticket: &str) -> PathBuf {
        self.holders.join(Path::new(ticket).with_extension("json"))
    }

    fn lock_updates(&self) -> io::Result<File> {
        // Each update owns the staging names until it publishes or exits.
        let lock = open_lock(&self.dir.join("updates.lock"))?;
        lock.lock()?;
        remove_if_exists(&self.dir.join("ticket.pending"))?;
        remove_if_exists(&self.dir.join("entry.tmp"))?;
        Ok(lock)
    }

    fn publish(self, entry: &Entry) -> io::Result<Ticket> {
        let _updates = self.lock_updates()?;
        let mut arrival = entry
            .since
            .duration_since(SystemTime::UNIX_EPOCH)
            .map_err(io::Error::other)?
            .as_nanos();
        let (name, path) = loop {
            let name = format!("{arrival:039}-{}.lock", entry.pid);
            let path = self.tickets.join(&name);
            if !path.try_exists()? {
                break (name, path);
            }
            arrival += 1;
        };
        let pending = self.dir.join("ticket.pending");
        let lock = File::create_new(&pending)?;
        // Publish the locked file itself so a scanner can never reap a live ticket.
        lock.lock()?;
        fs::rename(&pending, &path)?;
        if let Err(error) = self.write_json(&path.with_extension("json"), entry) {
            drop(lock);
            let _ = remove_ticket(&path);
            return Err(error);
        }
        Ok(Ticket {
            queue: self,
            name,
            path,
            lock: Some(lock),
            held: false,
            slot: None,
        })
    }

    fn live_tickets(&self) -> io::Result<Vec<PathBuf>> {
        let mut live = Vec::new();
        for item in fs::read_dir(&self.tickets)? {
            let path = item?.path();
            if path.extension().is_none_or(|ext| ext != "lock") {
                continue;
            }
            let file = match File::options().read(true).write(true).open(&path) {
                Ok(file) => file,
                Err(error) if error.kind() == io::ErrorKind::NotFound => continue,
                Err(error) => return Err(error),
            };
            if try_lock(&file)? {
                drop(file);
                remove_ticket(&path)?;
            } else {
                live.push(path);
            }
        }
        live.sort_unstable();
        Ok(live)
    }

    /// Read the live requests and the holders, and remove the records of holders that ended.
    fn view(&self) -> io::Result<View> {
        let live = self.live_tickets()?;
        let names: Vec<String> = live
            .iter()
            .filter_map(|path| path.file_name()?.to_str().map(str::to_owned))
            .collect();
        for item in fs::read_dir(&self.holders)? {
            let path = item?.path();
            let ticket = path.with_extension("lock");
            let alive = ticket
                .file_name()
                .and_then(|name| name.to_str())
                .is_some_and(|name| names.iter().any(|live| live == name));
            if !alive {
                remove_if_exists(&path)?;
            }
        }
        let mut waiting = Vec::new();
        let mut holders = Vec::new();
        for (path, name) in live.iter().zip(&names) {
            if let Some(holder) = read_json::<Holder>(&self.holder(name))? {
                holders.push(Held {
                    entry: holder.entry,
                    taken: holder.taken,
                });
                continue;
            }
            // A ticket with no entry yet cannot be told apart from an exclusive request.
            let entry =
                read_json::<Entry>(&path.with_extension("json"))?.unwrap_or_else(unknown_holder);
            waiting.push((name.clone(), entry));
        }
        let legacy = if holders.iter().any(|held| !held.entry.shared) {
            None
        } else {
            let lock = open_lock(&self.slot())?;
            if try_lock(&lock)? {
                None
            } else {
                let holder = read_json::<Holder>(&self.dir.join("holder.json"))?;
                Some(holder.map_or_else(unknown_holder, |holder| holder.entry))
            }
        };
        Ok(View {
            waiting,
            holders,
            legacy,
        })
    }

    fn write_json(&self, path: &Path, entry: &impl Serialize) -> io::Result<()> {
        let temporary = self.dir.join("entry.tmp");
        fs::write(&temporary, serde_json::to_vec(entry)?)?;
        fs::rename(temporary, path)
    }
}

fn unknown_holder() -> Entry {
    Entry {
        pid: 0,
        label: "another heph".into(),
        dir: PathBuf::new(),
        since: SystemTime::now(),
        shared: false,
    }
}

/// Windows paths ignore case, a trailing separator names the same folder, and a verbatim
/// path such as the one `canonicalize` gives names the same folder as the plain one.
fn same_dir(left: &Path, right: &Path) -> bool {
    let text = |path: &Path| {
        let text = path.to_string_lossy().replace('/', "\\").to_lowercase();
        let text = match text.strip_prefix(r"\\?\unc\") {
            Some(share) => format!(r"\\{share}"),
            None => text
                .strip_prefix(r"\\?\")
                .map_or(text.clone(), str::to_owned),
        };
        text.trim_end_matches('\\').to_owned()
    };
    text(left) == text(right)
}

/// The physical memory that a new process can get without paging, in MB.
#[cfg(windows)]
pub fn available_mb() -> Option<u64> {
    #[repr(C)]
    struct MemoryStatusEx {
        length: u32,
        memory_load: u32,
        total_phys: u64,
        avail_phys: u64,
        total_page_file: u64,
        avail_page_file: u64,
        total_virtual: u64,
        avail_virtual: u64,
        avail_extended_virtual: u64,
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GlobalMemoryStatusEx(buffer: *mut MemoryStatusEx) -> i32;
    }
    let mut status = MemoryStatusEx {
        length: size_of::<MemoryStatusEx>() as u32,
        memory_load: 0,
        total_phys: 0,
        avail_phys: 0,
        total_page_file: 0,
        avail_page_file: 0,
        total_virtual: 0,
        avail_virtual: 0,
        avail_extended_virtual: 0,
    };
    // SAFETY: the buffer is a MEMORYSTATUSEX with its length set, as the function requires.
    let filled = unsafe { GlobalMemoryStatusEx(&mut status) };
    (filled != 0).then_some(status.avail_phys / 1024 / 1024)
}

/// Other systems report no memory, so one Studio runs at a time.
#[cfg(not(windows))]
pub fn available_mb() -> Option<u64> {
    None
}

fn read_json<T: DeserializeOwned>(path: &Path) -> io::Result<Option<T>> {
    // A heph before parallel Studios reads some files without the update lock. A file that
    // it holds open while it is deleted refuses access for a moment, so a read tries again.
    let mut attempts = 0;
    loop {
        match fs::read(path) {
            Ok(bytes) => return Ok(Some(serde_json::from_slice(&bytes)?)),
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(error) if error.kind() == io::ErrorKind::PermissionDenied && attempts < 25 => {
                attempts += 1;
                thread::sleep(Duration::from_millis(20));
            }
            Err(error) => return Err(error),
        }
    }
}

pub(crate) fn open_lock(path: &Path) -> io::Result<File> {
    File::options()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(path)
}

fn try_lock(file: &File) -> io::Result<bool> {
    match file.try_lock() {
        Ok(()) => Ok(true),
        Err(TryLockError::WouldBlock) => Ok(false),
        Err(TryLockError::Error(error)) => Err(error),
    }
}

fn remove_ticket(path: &Path) -> io::Result<()> {
    remove_if_exists(&path.with_extension("json"))?;
    remove_if_exists(path)
}

fn remove_if_exists(path: &Path) -> io::Result<()> {
    match fs::remove_file(path) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        result => result,
    }
}

#[cfg(test)]
mod tests;
