use std::{
    env,
    fs::{self, File},
    io::Write,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{
        Barrier,
        atomic::{AtomicU32, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

use serde_json::{Value, json};

use heph::queue::{self, Request};

#[test]
fn two_simultaneous_requests_never_overlap() {
    verify_together(&["one", "two"]);
}

#[test]
fn eight_simultaneous_requests_each_run_once_per_round() {
    thread::scope(|scope| {
        let rounds = (0..3)
            .map(|_| scope.spawn(|| verify_together(&["a", "b", "c", "d", "e", "f", "g", "h"])))
            .collect::<Vec<_>>();
        for round in rounds {
            round.join().unwrap();
        }
    });
}

#[test]
fn four_requests_get_the_slot_in_arrival_order() {
    let fixture = Fixture::new();
    let labels = ["first", "second", "third", "fourth"];
    let mut processes = vec![fixture.start(labels[0], true)];
    fixture.await_status(Some("first"), &[]);
    for (index, label) in labels.iter().enumerate().skip(1) {
        thread::sleep(Duration::from_millis(150));
        processes.push(fixture.start(label, false));
        fixture.await_status(Some("first"), &labels[1..=index]);
    }

    fixture.release();
    for mut process in processes {
        process.finish();
    }
    assert_eq!(fixture.runs(), labels);
    fixture.assert_idle();
}

#[test]
fn a_killed_waiter_does_not_block_the_next_request() {
    let fixture = Fixture::new();
    let mut holder = fixture.start("holder", true);
    fixture.await_status(Some("holder"), &[]);
    let mut killed = fixture.start("killed", false);
    fixture.await_status(Some("holder"), &["killed"]);
    let mut next = fixture.start("next", false);
    fixture.await_status(Some("holder"), &["killed", "next"]);
    killed.kill();
    fixture.await_status(Some("holder"), &["next"]);
    fixture.release();
    holder.finish();
    next.finish();
    assert_eq!(fixture.runs(), ["holder", "next"]);
    fixture.assert_idle();
}

#[test]
fn a_killed_holder_releases_the_slot() {
    let fixture = Fixture::new();
    let mut holder = fixture.start("killed", true);
    fixture.await_status(Some("killed"), &[]);
    eventually("first command to start", || {
        (fixture.events() == "start killed\n").then_some(())
    });
    let mut next = fixture.start("next", false);
    fixture.await_status(Some("killed"), &["next"]);
    holder.kill();
    next.finish();
    fixture.assert_idle();
    fixture.release();
    eventually("orphaned test command to finish", || {
        (fixture.events() == "start killed\nstart next\nend next\nend killed\n").then_some(())
    });
}

#[test]
fn status_reports_the_holder_waiters_and_an_empty_queue() {
    let fixture = Fixture::new();
    fixture.assert_idle();
    let mut holder = fixture.start("working", true);
    fixture.await_status(Some("working"), &[]);
    let mut first = fixture.start("waiting-a", false);
    fixture.await_status(Some("working"), &["waiting-a"]);
    let mut second = fixture.start("waiting-b", false);
    let report = fixture.await_status(Some("working"), &["waiting-a", "waiting-b"]);
    for (entry, process) in [
        (&report["holders"][0], &holder),
        (&report["waiting"][0], &first),
        (&report["waiting"][1], &second),
    ] {
        assert_eq!(entry["pid"], process.child.id());
        assert_eq!(Path::new(entry["dir"].as_str().unwrap()), fixture.dir);
        assert!(entry["age_ms"].as_u64().is_some());
    }
    let text = fixture.heph().args(["queue", "status"]).output().unwrap();
    assert!(text.status.success());
    let stdout = String::from_utf8(text.stdout).unwrap();
    assert!(stdout.contains("Holder \"working\""));
    assert!(stdout.contains("Waiting \"waiting-a\""));
    assert!(stdout.contains("Waiting \"waiting-b\""));
    assert!(stdout.contains("age "));

    eventually("wait message naming the holder", || {
        let stderr = first.stderr();
        stderr.contains("\"working\"").then_some(())
    });
    fixture.release();
    for process in [&mut holder, &mut first, &mut second] {
        process.finish();
    }
    assert_eq!(first.stderr().lines().count(), 1);
    fixture.assert_idle();
}

#[test]
fn acquire_reports_a_position_change_with_the_same_holder() {
    let fixture = Fixture::new();
    let mut holder = fixture.start("holder", true);
    fixture.await_status(Some("holder"), &[]);
    let mut ahead = fixture.start("ahead", false);
    fixture.await_status(Some("holder"), &["ahead"]);

    let mut updates = Vec::new();
    let request = Request {
        label: "local".into(),
        dir: fixture.dir.clone(),
        shared: false,
    };
    let slot = queue::acquire(&fixture.dir, &request, &mut |status| {
        let holder = status.holders.first().map(|entry| entry.label.clone());
        let waiting = status
            .waiting
            .iter()
            .map(|entry| entry.label.clone())
            .collect::<Vec<_>>();
        updates.push((holder, waiting));
        match updates.len() {
            1 => ahead.kill(),
            2 => fixture.release(),
            _ => {}
        }
    })
    .unwrap();
    assert!(slot.waited() >= Duration::from_millis(200));
    drop(slot);
    assert!(
        updates.starts_with(&[
            (
                Some("holder".into()),
                vec!["ahead".to_owned(), "local".to_owned()]
            ),
            (Some("holder".into()), vec!["local".to_owned()]),
        ]),
        "queue updates: {updates:?}"
    );
    holder.finish();
    fixture.assert_idle();
}

#[test]
fn shared_requests_of_two_games_run_together() {
    let fixture = Fixture::new();
    let mut first = fixture.start_shared("game-a", "a", true);
    fixture.await_holders(&["a"], &[]);
    let mut second = fixture.start_shared("game-b", "b", true);
    fixture.await_holders(&["a", "b"], &[]);
    eventually("both commands to start", || {
        let events = fixture.events();
        (events.contains("start a") && events.contains("start b")).then_some(())
    });
    fixture.release();
    first.finish();
    second.finish();
    fixture.assert_idle();
}

#[test]
fn a_shared_request_waits_for_its_own_game() {
    let fixture = Fixture::new();
    let mut first = fixture.start_shared("game-a", "first", true);
    fixture.await_holders(&["first"], &[]);
    let mut same = fixture.start_shared("game-a", "same", false);
    // `same` must wait before `other` asks, so that `other` has an older request to pass.
    fixture.await_holders(&["first"], &["same"]);
    let mut other = fixture.start_shared("game-b", "other", false);
    // The request of another game passes the one that waits for its game.
    other.finish();
    fixture.await_holders(&["first"], &["same"]);
    eventually("wait message naming the same game", || {
        same.stderr().contains("plays the same game").then_some(())
    });
    fixture.release();
    first.finish();
    same.finish();
    fixture.assert_idle();
}

#[test]
fn status_recovers_interrupted_ticket_publication() {
    let fixture = Fixture::new();
    fixture.assert_idle();
    let queue = fixture.dir.join("queue");
    let remnants = ["ticket.pending", "entry.tmp", "tickets/0001-1.lock"];
    for path in remnants {
        fs::write(queue.join(path), b"").unwrap();
    }

    fixture.assert_idle();
    for path in remnants {
        assert!(!queue.join(path).exists());
    }
    fixture.start("after-crash", false).finish();
    assert_eq!(fixture.runs(), ["after-crash"]);
}

#[test]
fn run_propagates_the_commands_exit_code() {
    let fixture = Fixture::new();
    let code = if cfg!(windows) { 301 } else { 37 };
    let status = fixture
        .run_command("returns-error", false)
        .env("HEPH_QUEUE_TEST_EXIT", code.to_string())
        .stdout(Stdio::null())
        .status()
        .unwrap();
    assert_eq!(status.code(), Some(code));
    fixture.assert_idle();
}

#[test]
#[ignore = "launched as the queue command by the process tests"]
fn record_command() {
    if let Some(code) = env::var_os("HEPH_QUEUE_TEST_EXIT") {
        std::process::exit(code.to_str().unwrap().parse().unwrap());
    }
    let dir = env::current_dir().unwrap();
    let path =
        |name: &str, file: &str| env::var_os(name).map_or_else(|| dir.join(file), PathBuf::from);
    let events = path("HEPH_QUEUE_TEST_EVENTS", "events");
    let release = path("HEPH_QUEUE_TEST_RELEASE", "release");
    let label = env::var("HEPH_QUEUE_TEST_LABEL").unwrap();
    let append = |phase| {
        let mut file = File::options()
            .append(true)
            .create(true)
            .open(&events)
            .unwrap();
        file.write_all(format!("{phase} {label}\n").as_bytes())
            .unwrap();
    };
    append("start");
    if env::var("HEPH_QUEUE_TEST_HOLD").unwrap() == "1" {
        eventually("release marker", || release.exists().then_some(()));
    }
    thread::sleep(Duration::from_millis(35));
    append("end");
}

struct Fixture {
    dir: PathBuf,
}

struct RequestProcess {
    child: Child,
    stderr: PathBuf,
}

impl Fixture {
    fn new() -> Self {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let index = NEXT.fetch_add(1, Ordering::Relaxed);
        let dir = Path::new(env!("CARGO_TARGET_TMPDIR"))
            .join(format!("queue-{}-{index}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        Self { dir }
    }

    fn heph(&self) -> Command {
        let mut command = Command::new(env!("CARGO_BIN_EXE_heph"));
        command.current_dir(&self.dir).env("HEPH_HOME", &self.dir);
        command
    }

    fn run_command(&self, label: &str, hold: bool) -> Command {
        let mut command = self.heph();
        command
            .args(["queue", "run", "--label", label, "--"])
            .arg(env::current_exe().unwrap())
            .args(["--exact", "record_command", "--ignored"])
            .env("HEPH_QUEUE_TEST_LABEL", label)
            .env("HEPH_QUEUE_TEST_HOLD", if hold { "1" } else { "0" });
        command
    }

    fn start(&self, label: &str, hold: bool) -> RequestProcess {
        let stderr = self.dir.join(format!("{label}.stderr"));
        let child = self
            .run_command(label, hold)
            .stdout(Stdio::null())
            .stderr(File::create(&stderr).unwrap())
            .spawn()
            .unwrap();
        RequestProcess { child, stderr }
    }

    /// Start a shared request from a game folder inside the fixture. The memory needs are
    /// zero, so the result does not depend on the memory of the machine.
    fn start_shared(&self, game: &str, label: &str, hold: bool) -> RequestProcess {
        let dir = self.dir.join(game);
        fs::create_dir_all(&dir).unwrap();
        let stderr = self.dir.join(format!("{label}.stderr"));
        let mut command = self.heph();
        command
            .current_dir(&dir)
            .env("HEPH_STUDIO_MB", "0")
            .env("HEPH_RESERVE_MB", "0")
            .args(["queue", "run", "--shared", "--label", label, "--"])
            .arg(env::current_exe().unwrap())
            .args(["--exact", "record_command", "--ignored"])
            .env("HEPH_QUEUE_TEST_LABEL", label)
            .env("HEPH_QUEUE_TEST_EVENTS", self.dir.join("events"))
            .env("HEPH_QUEUE_TEST_RELEASE", self.dir.join("release"))
            .env("HEPH_QUEUE_TEST_HOLD", if hold { "1" } else { "0" });
        let child = command
            .stdout(Stdio::null())
            .stderr(File::create(&stderr).unwrap())
            .spawn()
            .unwrap();
        RequestProcess { child, stderr }
    }

    fn await_holders(&self, holders: &[&str], waiting: &[&str]) -> Value {
        let labels = |value: &Value| {
            let mut labels = value
                .as_array()
                .unwrap()
                .iter()
                .map(|entry| entry["label"].as_str().unwrap().to_owned())
                .collect::<Vec<_>>();
            labels.sort_unstable();
            labels
        };
        eventually("expected holders", || {
            let status = self.status();
            (labels(&status["holders"]) == holders && labels(&status["waiting"]) == waiting)
                .then_some(status)
        })
    }

    fn start_together(&self, labels: &[&str]) -> Vec<RequestProcess> {
        let ready = Barrier::new(labels.len());
        thread::scope(|scope| {
            let launches = labels
                .iter()
                .map(|&label| {
                    let ready = &ready;
                    scope.spawn(move || {
                        ready.wait();
                        self.start(label, true)
                    })
                })
                .collect::<Vec<_>>();
            launches
                .into_iter()
                .map(|launch| launch.join().unwrap())
                .collect()
        })
    }

    fn status(&self) -> Value {
        let output = self
            .heph()
            .args(["queue", "status", "--json"])
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "status failed: {}",
            String::from_utf8_lossy(&output.stderr)
        );
        serde_json::from_slice(&output.stdout).unwrap()
    }

    fn await_status(&self, holder: Option<&str>, waiting: &[&str]) -> Value {
        eventually("expected queue status", || {
            let status = self.status();
            let labels = status["waiting"]
                .as_array()
                .unwrap()
                .iter()
                .map(|entry| entry["label"].as_str().unwrap());
            let holders = status["holders"]
                .as_array()
                .unwrap()
                .iter()
                .map(|entry| entry["label"].as_str().unwrap());
            (holders.eq(holder) && labels.eq(waiting.iter().copied())).then_some(status)
        })
    }

    fn assert_idle(&self) {
        assert_eq!(self.status(), json!({"holders": [], "waiting": []}));
    }

    fn release(&self) {
        File::create(self.dir.join("release")).unwrap();
    }

    fn events(&self) -> String {
        match fs::read_to_string(self.dir.join("events")) {
            Ok(events) => events,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => String::new(),
            Err(error) => panic!("cannot read recorded events: {error}"),
        }
    }

    fn runs(&self) -> Vec<String> {
        let events = self.events();
        let lines = events.lines().collect::<Vec<_>>();
        let (pairs, remainder) = lines.as_chunks::<2>();
        assert!(remainder.is_empty(), "{events}");
        pairs
            .iter()
            .map(|[start, end]| {
                let label = start.strip_prefix("start ").unwrap();
                assert_eq!(end.strip_prefix("end "), Some(label), "{events}");
                label.to_owned()
            })
            .collect()
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.dir);
    }
}

impl RequestProcess {
    fn kill(&mut self) {
        self.child.kill().unwrap();
        self.child.wait().unwrap();
    }

    fn finish(&mut self) {
        let status = eventually("queued process to exit", || self.child.try_wait().unwrap());
        assert!(status.success(), "queue run failed: {}", self.stderr());
    }

    fn stderr(&self) -> String {
        fs::read_to_string(&self.stderr).unwrap()
    }
}

impl Drop for RequestProcess {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn verify_together(labels: &[&str]) {
    let fixture = Fixture::new();
    let processes = fixture.start_together(labels);
    eventually("all simultaneous requests to enter the queue", || {
        let status = fixture.status();
        (status["holders"].as_array().unwrap().len() == 1
            && status["waiting"].as_array().unwrap().len() == labels.len() - 1)
            .then_some(())
    });
    fixture.release();
    for mut process in processes {
        process.finish();
    }
    let mut ran = fixture.runs();
    ran.sort_unstable();
    let mut expected = labels.to_vec();
    expected.sort_unstable();
    assert_eq!(ran, expected);
    fixture.assert_idle();
}

fn eventually<T>(description: &str, mut check: impl FnMut() -> Option<T>) -> T {
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        if let Some(value) = check() {
            return value;
        }
        assert!(
            Instant::now() < deadline,
            "timed out waiting for {description}"
        );
        thread::sleep(Duration::from_millis(10));
    }
}
