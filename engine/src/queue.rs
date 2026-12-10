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

pub struct Request {
    pub label: String,
    pub dir: PathBuf,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct Entry {
    pub pid: u32,
    pub label: String,
    pub dir: PathBuf,
    pub since: SystemTime,
}

#[derive(Debug)]
pub struct Status {
    pub holder: Option<Entry>,
    pub waiting: Vec<Entry>,
}

pub struct Slot {
    waited: Duration,
    entry: Entry,
    ticket: Ticket,
}

struct Ticket {
    queue: Queue,
    name: String,
    path: PathBuf,
    lock: Option<File>,
    slot: Option<File>,
}

#[derive(Deserialize, Serialize)]
struct Holder {
    ticket: String,
    #[serde(flatten)]
    entry: Entry,
}

struct Queue {
    dir: PathBuf,
    tickets: PathBuf,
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
    acquire_after_launch(home, request, on_wait, LAUNCH_GRACE)
}

fn acquire_after_launch(
    home: &Path,
    request: &Request,
    on_wait: &mut dyn FnMut(&Status),
    grace: Duration,
) -> io::Result<Slot> {
    let started = Instant::now();
    let entry = Entry {
        pid: std::process::id(),
        label: request.label.clone(),
        dir: request.dir.clone(),
        since: SystemTime::now(),
    };
    let mut ticket = Queue::open(home)?.publish(&entry)?;
    let holder_path = ticket.queue.dir.join("holder.json");
    let slot_path = ticket.queue.dir.join("slot.lock");
    let mut last_wait = None;
    loop {
        let (position, status) = {
            let queue = &ticket.queue;
            let _updates = queue.lock_updates()?;
            let live = queue.live_tickets()?;
            let position = live.iter().take_while(|path| *path < &ticket.path).count();
            if position == 0 {
                let lock = open_lock(&slot_path)?;
                if try_lock(&lock)? {
                    let holder = Holder {
                        ticket: ticket.name.clone(),
                        entry: entry.clone(),
                    };
                    queue.write_json(&holder_path, &holder)?;
                    ticket.slot = Some(lock);
                    break;
                }
            }
            (position, Queue::snapshot(&holder_path, &live)?)
        };
        let change = (position, status.holder.clone());
        if last_wait.as_ref() != Some(&change) {
            on_wait(&status);
            last_wait = Some(change);
        }
        thread::sleep(POLL_INTERVAL);
    }
    // A holder that died while Forge started Studio for it left its launch marker. The
    // detached launch can still open that Studio, so a request for another directory
    // waits until the launch is too old to be running.
    let launch_path = ticket.queue.launch();
    let mut announced = false;
    while let Some(launch) = read_json::<Entry>(&launch_path)? {
        if launch.dir == request.dir {
            break;
        }
        let Some(left) = launch
            .since
            .elapsed()
            .ok()
            .and_then(|age| grace.checked_sub(age))
            .filter(|left| !left.is_zero())
        else {
            remove_if_exists(&launch_path)?;
            break;
        };
        if !announced {
            on_wait(&Status {
                holder: Some(launch),
                waiting: Vec::new(),
            });
            announced = true;
        }
        thread::sleep(POLL_INTERVAL.min(left));
    }
    Ok(Slot {
        waited: started.elapsed(),
        entry,
        ticket,
    })
}

pub fn status(home: &Path) -> io::Result<Status> {
    let queue = Queue::open(home)?;
    let _updates = queue.lock_updates()?;
    let live = queue.live_tickets()?;
    Queue::snapshot(&queue.dir.join("holder.json"), &live)
}

impl Slot {
    pub fn waited(&self) -> Duration {
        self.waited
    }

    /// Record that this holder starts Studio now. The record outlives a holder that dies,
    /// and it then delays the next holder of another directory. See `LAUNCH_GRACE`.
    pub fn launch_begins(&self) -> io::Result<()> {
        let queue = &self.ticket.queue;
        let _updates = queue.lock_updates()?;
        let launch = Entry {
            label: format!("Studio launch of {}", self.entry.label),
            since: SystemTime::now(),
            ..self.entry.clone()
        };
        queue.write_json(&queue.launch(), &launch)
    }

    /// Remove the record once the Studio process runs or the launch failed. A record
    /// that stays costs the next holder of another directory one grace period at most.
    pub fn launch_ended(&self) {
        let _ = remove_if_exists(&self.ticket.queue.launch());
    }
}

impl Drop for Ticket {
    fn drop(&mut self) {
        let Ok(_updates) = self.queue.lock_updates() else {
            return;
        };
        if self.slot.is_some() {
            let _ = remove_if_exists(&self.queue.dir.join("holder.json"));
        }
        drop(self.lock.take());
        let _ = remove_ticket(&self.path);
        drop(self.slot.take());
    }
}

impl Queue {
    fn open(home: &Path) -> io::Result<Self> {
        let dir = home.join("queue");
        let tickets = dir.join("tickets");
        fs::create_dir_all(&tickets)?;
        Ok(Self { dir, tickets })
    }

    fn launch(&self) -> PathBuf {
        self.dir.join("launch.json")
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

    fn snapshot(holder_path: &Path, live: &[PathBuf]) -> io::Result<Status> {
        let holder = read_json::<Holder>(holder_path)?
            .filter(|holder| live.iter().any(|path| is_holder(holder, path)));
        if holder.is_none() {
            remove_if_exists(holder_path)?;
        }
        let mut waiting = Vec::new();
        for path in live {
            if holder
                .as_ref()
                .is_some_and(|holder| is_holder(holder, path))
            {
                continue;
            }
            if let Some(entry) = read_json(&path.with_extension("json"))? {
                waiting.push(entry);
            }
        }
        Ok(Status {
            holder: holder.map(|holder| holder.entry),
            waiting,
        })
    }

    fn write_json(&self, path: &Path, entry: &impl Serialize) -> io::Result<()> {
        let temporary = self.dir.join("entry.tmp");
        fs::write(&temporary, serde_json::to_vec(entry)?)?;
        fs::rename(temporary, path)
    }
}

fn is_holder(holder: &Holder, path: &Path) -> bool {
    path.file_name() == Some(holder.ticket.as_ref())
}

fn read_json<T: DeserializeOwned>(path: &Path) -> io::Result<Option<T>> {
    match fs::read(path) {
        Ok(bytes) => Ok(Some(serde_json::from_slice(&bytes)?)),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error),
    }
}

fn open_lock(path: &Path) -> io::Result<File> {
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
mod tests {
    use std::sync::atomic::{AtomicU32, Ordering};

    use super::*;

    const LONG: Duration = Duration::from_secs(600);

    struct Home(PathBuf);

    impl Home {
        fn new() -> Self {
            static NEXT: AtomicU32 = AtomicU32::new(0);
            let index = NEXT.fetch_add(1, Ordering::Relaxed);
            let dir = env::temp_dir().join(format!("heph-launch-{}-{index}", std::process::id()));
            fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }

        fn take(&self, dir: &str, grace: Duration) -> (Slot, Vec<String>) {
            let request = Request {
                label: format!("replay in {dir}"),
                dir: dir.into(),
            };
            let mut waits = Vec::new();
            let slot = acquire_after_launch(
                &self.0,
                &request,
                &mut |status| {
                    waits.extend(status.holder.as_ref().map(|holder| holder.label.clone()))
                },
                grace,
            )
            .unwrap();
            (slot, waits)
        }

        fn launch(&self) -> PathBuf {
            self.0.join("queue/launch.json")
        }
    }

    impl Drop for Home {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn a_request_for_another_directory_waits_for_an_unfinished_launch() {
        let home = Home::new();
        let grace = Duration::from_millis(600);
        let (dead, _) = home.take("one", grace);
        // The record carries the system clock, so the test reads the same clock.
        let begun = SystemTime::now();
        dead.launch_begins().unwrap();
        drop(dead);

        let (_slot, waits) = home.take("two", grace);
        let waited = begun.elapsed().unwrap();
        assert!(waited >= grace, "{waited:?}");
        assert_eq!(waits, ["Studio launch of replay in one"]);
        assert!(!home.launch().exists());
    }

    #[test]
    fn a_request_for_the_same_directory_does_not_wait() {
        let home = Home::new();
        let (dead, _) = home.take("one", LONG);
        dead.launch_begins().unwrap();
        drop(dead);

        let (_slot, waits) = home.take("one", LONG);
        assert!(waits.is_empty(), "{waits:?}");
        assert!(home.launch().exists());
    }

    #[test]
    fn a_finished_launch_delays_nobody() {
        let home = Home::new();
        let (first, _) = home.take("one", LONG);
        first.launch_begins().unwrap();
        assert!(home.launch().exists());
        first.launch_ended();
        drop(first);

        let (_slot, waits) = home.take("two", LONG);
        assert!(waits.is_empty(), "{waits:?}");
    }
}
