use std::{
    sync::{
        atomic::{AtomicU32, Ordering},
        mpsc,
    },
    thread,
};

use super::*;

const LONG: Duration = Duration::from_secs(600);
const PLENTY: u64 = 64_000;

fn policy() -> Policy {
    Policy {
        max_studios: 4,
        studio_mb: 3_500,
        reserve_mb: 1_500,
        warmup: Duration::from_secs(90),
    }
}

fn entry(pid: u32, dir: &str, shared: bool) -> Entry {
    Entry {
        pid,
        label: format!("request {pid}"),
        dir: dir.into(),
        since: SystemTime::now(),
        shared,
    }
}

fn held(pid: u32, dir: &str, shared: bool, age: Duration) -> Held {
    Held {
        entry: entry(pid, dir, shared),
        taken: SystemTime::now() - age,
    }
}

fn view(holders: Vec<Held>, waiting: Vec<(&str, Entry)>) -> View {
    View {
        waiting: waiting
            .into_iter()
            .map(|(name, entry)| (name.to_owned(), entry))
            .collect(),
        holders,
        legacy: None,
    }
}

fn decide_now(me: &Entry, view: &View, available: Option<u64>) -> Result<(), Wait> {
    decide("5", me, view, &policy(), SystemTime::now(), &mut || {
        available
    })
}

const OLD: Duration = Duration::from_secs(600);

#[test]
fn the_first_request_runs_whatever_the_memory() {
    let me = entry(1, "a", true);
    assert_eq!(decide_now(&me, &view(vec![], vec![]), None), Ok(()));
}

#[test]
fn a_second_game_runs_when_the_memory_covers_it() {
    let me = entry(2, "b", true);
    let running = view(vec![held(1, "a", true, OLD)], vec![]);
    assert_eq!(decide_now(&me, &running, Some(5_000)), Ok(()));
    assert_eq!(
        decide_now(&me, &running, Some(4_999)),
        Err(Wait::Memory {
            available_mb: Some(4_999),
            needed_mb: 5_000
        })
    );
    assert!(matches!(
        decide_now(&me, &running, None),
        Err(Wait::Memory {
            available_mb: None,
            ..
        })
    ));
}

#[test]
fn a_studio_that_still_starts_counts_the_memory_it_will_take() {
    let me = entry(2, "b", true);
    let starting = view(vec![held(1, "a", true, Duration::ZERO)], vec![]);
    assert!(matches!(
        decide_now(&me, &starting, Some(8_499)),
        Err(Wait::Memory {
            needed_mb: 8_500,
            ..
        })
    ));
    assert_eq!(decide_now(&me, &starting, Some(8_500)), Ok(()));
}

#[test]
fn the_same_game_waits_for_its_own_replay() {
    let me = entry(2, r"D:\Games\A\", true);
    let running = view(vec![held(1, "d:/games/a", true, OLD)], vec![]);
    assert!(matches!(
        decide_now(&me, &running, Some(PLENTY)),
        Err(Wait::SameDirectory(holder)) if holder.pid == 1
    ));
}

#[test]
fn an_older_request_goes_first_unless_its_game_is_busy() {
    let me = entry(3, "c", true);
    let older_free = view(
        vec![held(1, "a", true, OLD)],
        vec![("4", entry(2, "b", true))],
    );
    assert!(matches!(
        decide_now(&me, &older_free, Some(PLENTY)),
        Err(Wait::Ahead(entry)) if entry.pid == 2
    ));
    let older_blocked = view(
        vec![held(1, "a", true, OLD)],
        vec![("4", entry(2, "a", true))],
    );
    assert_eq!(decide_now(&me, &older_blocked, Some(PLENTY)), Ok(()));
    let younger = view(
        vec![held(1, "a", true, OLD)],
        vec![("6", entry(2, "b", true))],
    );
    assert_eq!(decide_now(&me, &younger, Some(PLENTY)), Ok(()));
}

#[test]
fn nothing_passes_an_older_exclusive_request() {
    let me = entry(3, "c", true);
    let waiting = view(
        vec![held(1, "a", true, OLD)],
        vec![("4", entry(2, "a", false))],
    );
    assert!(matches!(
        decide_now(&me, &waiting, Some(PLENTY)),
        Err(Wait::Ahead(entry)) if entry.pid == 2
    ));
}

#[test]
fn an_exclusive_request_runs_alone() {
    let shared = entry(2, "b", true);
    let alone = view(vec![held(1, "a", false, OLD)], vec![]);
    assert!(matches!(
        decide_now(&shared, &alone, Some(PLENTY)),
        Err(Wait::Exclusive(entry)) if entry.pid == 1
    ));
    let exclusive = entry(3, "c", false);
    let busy = view(vec![held(1, "a", true, OLD)], vec![]);
    assert!(matches!(
        decide_now(&exclusive, &busy, Some(PLENTY)),
        Err(Wait::Held(entry)) if entry.pid == 1
    ));
    assert_eq!(decide_now(&exclusive, &view(vec![], vec![]), None), Ok(()));
}

#[test]
fn an_older_heph_holding_the_machine_blocks_everyone() {
    let mut legacy = view(vec![], vec![]);
    legacy.legacy = Some(entry(9, "z", false));
    assert!(matches!(
        decide_now(&entry(1, "a", true), &legacy, Some(PLENTY)),
        Err(Wait::Exclusive(entry)) if entry.pid == 9
    ));
}

#[test]
fn a_folder_is_the_same_whatever_its_spelling() {
    let plain = Path::new(r"D:\Games\Nest");
    assert!(same_dir(plain, Path::new(r"\\?\D:\games\nest\")));
    assert!(same_dir(plain, Path::new("d:/games/nest")));
    assert!(same_dir(
        Path::new(r"\\server\share\nest"),
        Path::new(r"\\?\UNC\server\share\nest")
    ));
    assert!(!same_dir(plain, Path::new(r"D:\Games\Nest2")));
}

#[test]
fn the_cap_holds_whatever_the_memory() {
    let me = entry(5, "e", true);
    let full = view(
        (1..=4)
            .map(|pid| held(pid, &pid.to_string(), true, OLD))
            .collect(),
        vec![],
    );
    assert_eq!(
        decide_now(&me, &full, Some(PLENTY)),
        Err(Wait::Full { max: 4 })
    );
}

struct Home(PathBuf);

impl Home {
    fn new() -> Self {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let index = NEXT.fetch_add(1, Ordering::Relaxed);
        let dir = env::temp_dir().join(format!("heph-queue-{}-{index}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }

    fn request(dir: &str, shared: bool) -> Request {
        Request {
            label: format!("replay in {dir}"),
            dir: dir.into(),
            shared,
        }
    }

    fn take(&self, dir: &str, shared: bool) -> Slot {
        acquire_with(
            &self.0,
            &Self::request(dir, shared),
            &mut |_| {},
            &policy(),
            &mut || Some(PLENTY),
        )
        .unwrap()
    }

    /// Start a request on another thread, and report each wait and the slot.
    fn take_later(
        &self,
        dir: &str,
        shared: bool,
    ) -> (mpsc::Receiver<Option<Wait>>, thread::JoinHandle<Slot>) {
        let (send, receive) = mpsc::channel();
        let home = self.0.clone();
        let request = Self::request(dir, shared);
        let handle = thread::spawn(move || {
            let slot = acquire_with(
                &home,
                &request,
                &mut |status| {
                    let _ = send.send(status.wait.clone());
                },
                &policy(),
                &mut || Some(PLENTY),
            )
            .unwrap();
            let _ = send.send(None);
            slot
        });
        (receive, handle)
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
fn two_games_hold_slots_at_once() {
    let home = Home::new();
    let _first = home.take("one", true);
    let _second = home.take("two", true);
    let status = status(&home.0).unwrap();
    assert_eq!(status.holders.len(), 2);
    assert!(status.waiting.is_empty());
}

#[test]
fn an_exclusive_request_waits_for_the_holders_to_finish() {
    let home = Home::new();
    let shared = home.take("one", true);
    let (waits, handle) = home.take_later("two", false);
    let first = waits.recv_timeout(Duration::from_secs(5)).unwrap();
    assert!(matches!(first, Some(Wait::Held(_))), "{first:?}");
    assert!(waits.recv_timeout(Duration::from_millis(600)).is_err());
    drop(shared);
    assert_eq!(waits.recv_timeout(Duration::from_secs(5)).unwrap(), None);
    let exclusive = handle.join().unwrap();
    assert!(
        status(&home.0)
            .unwrap()
            .holders
            .iter()
            .all(|entry| !entry.shared)
    );
    drop(exclusive);
    assert!(!home.0.join("queue/holder.json").exists());
}

#[test]
fn the_lock_of_an_older_heph_blocks_a_shared_request() {
    let home = Home::new();
    let queue = Queue::open(&home.0).unwrap();
    let legacy = open_lock(&queue.slot()).unwrap();
    legacy.lock().unwrap();
    let (waits, handle) = home.take_later("one", true);
    let first = waits.recv_timeout(Duration::from_secs(5)).unwrap();
    assert!(matches!(first, Some(Wait::Exclusive(_))), "{first:?}");
    drop(legacy);
    assert_eq!(waits.recv_timeout(Duration::from_secs(5)).unwrap(), None);
    drop(handle.join().unwrap());
}

#[test]
fn the_record_of_a_holder_that_ended_disappears() {
    let home = Home::new();
    let queue = Queue::open(&home.0).unwrap();
    let ghost = Holder {
        ticket: "0001-1.lock".into(),
        entry: entry(1, "one", true),
        taken: SystemTime::now(),
    };
    queue
        .write_json(&queue.holder("0001-1.lock"), &ghost)
        .unwrap();
    assert!(status(&home.0).unwrap().holders.is_empty());
    assert!(!queue.holder("0001-1.lock").exists());
}

#[test]
fn launches_run_one_at_a_time() {
    let home = Home::new();
    let first = home.take("one", true);
    let second = home.take("two", true);
    let launch = first.launch(&mut |_| {}).unwrap();
    let (send, receive) = mpsc::channel();
    thread::scope(|scope| {
        scope.spawn(|| {
            let _launch = second
                .launch(&mut |wait| {
                    let _ = send.send(Some(wait.clone()));
                })
                .unwrap();
            let _ = send.send(None);
        });
        let wait = receive.recv_timeout(Duration::from_secs(5)).unwrap();
        assert!(matches!(wait, Some(Wait::Launch(_))), "{wait:?}");
        assert!(receive.recv_timeout(Duration::from_millis(600)).is_err());
        drop(launch);
        assert_eq!(receive.recv_timeout(Duration::from_secs(5)).unwrap(), None);
    });
    assert!(!home.launch().exists());
}

#[test]
fn a_launch_of_another_directory_waits_for_an_unfinished_launch() {
    let home = Home::new();
    let grace = Duration::from_millis(600);
    // A holder that dies during its launch releases its locks with its process and leaves
    // its record. The record carries the system clock, so the test reads the same clock.
    let queue = Queue::open(&home.0).unwrap();
    let begun = SystemTime::now();
    let dead = Entry {
        label: "Studio launch of replay in one".into(),
        since: begun,
        ..entry(1, "one", true)
    };
    queue.write_json(&queue.launch(), &dead).unwrap();

    let slot = home.take("two", true);
    let mut waits = Vec::new();
    let _launch = slot
        .launch_after(&mut |wait| waits.push(wait.clone()), grace)
        .unwrap();
    let waited = begun.elapsed().unwrap();
    assert!(waited >= grace, "{waited:?}");
    assert!(
        matches!(waits.as_slice(), [Wait::Launch(entry)] if entry.label == "Studio launch of replay in one"),
        "{waits:?}"
    );
}

#[test]
fn a_launch_of_the_same_directory_does_not_wait() {
    let home = Home::new();
    let queue = Queue::open(&home.0).unwrap();
    let stale = Entry {
        label: "Studio launch of replay in one".into(),
        ..entry(1, "one", true)
    };
    queue.write_json(&queue.launch(), &stale).unwrap();

    let slot = home.take("one", true);
    let mut waits = Vec::new();
    let launch = slot
        .launch_after(&mut |wait| waits.push(wait.clone()), LONG)
        .unwrap();
    assert!(waits.is_empty(), "{waits:?}");
    assert!(home.launch().exists());
    drop(launch);
    assert!(!home.launch().exists());
}
