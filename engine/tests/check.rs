use std::process::{Command, Output};

use serde_json::{Value, json};

#[test]
fn prints_counts_for_valid_scenarios() {
    let output = heph(&["check", "scenarios/boot.toml", "scenarios/loop.toml"]);
    assert_eq!(output.status.code(), Some(0));
    assert!(output.stderr.is_empty());
    let stdout = String::from_utf8(output.stdout).unwrap();
    assert_eq!(
        stdout.lines().collect::<Vec<_>>(),
        [
            "boot: 3 steps, 0 arrange steps",
            "loop: 21 steps, 2 arrange steps"
        ]
    );
}

#[test]
fn prints_each_problem_and_still_checks_the_other_files() {
    let output = heph(&[
        "check",
        "tests/fixtures/invalid.toml",
        "scenarios/boot.toml",
    ]);
    assert_eq!(output.status.code(), Some(2));
    assert_eq!(
        String::from_utf8(output.stdout).unwrap().trim(),
        "boot: 3 steps, 0 arrange steps"
    );
    let stderr = String::from_utf8(output.stderr).unwrap();
    let problems: Vec<_> = stderr.lines().collect();
    assert_eq!(problems.len(), 2);
    assert!(
        problems
            .iter()
            .all(|line| line.starts_with("tests/fixtures/invalid.toml:"))
    );
    assert!(stderr.contains("unknown key 'obsolete' from step 'join'"));
    assert!(stderr.contains("step 'join'.timeout must be a finite number of seconds above zero"));
}

#[test]
fn prints_one_json_report_for_mixed_results() {
    let output = heph(&[
        "check",
        "scenarios/loop.toml",
        "tests/fixtures/invalid.toml",
        "--json",
    ]);
    assert_eq!(output.status.code(), Some(2));
    assert!(output.stderr.is_empty());
    let report: Value = serde_json::from_slice(&output.stdout).unwrap();
    let files = report["files"].as_array().unwrap();
    assert_eq!(files.len(), 2);
    assert_eq!(files[0]["file"], "scenarios/loop.toml");
    assert_eq!(files[0]["name"], "loop");
    assert!(
        files[0]["summary"]
            .as_str()
            .unwrap()
            .starts_with("One player buys an egg")
    );
    let steps = files[0]["steps"].as_array().unwrap();
    assert_eq!(steps.len(), 21);
    assert_eq!(
        steps[0],
        json!({"id": "join-with-50-coins", "action": null, "wait_for": 4, "expect": 3, "save": []})
    );
    assert_eq!(steps[1]["action"], "arrange");
    assert_eq!(
        steps[8],
        json!({"id": "note-the-wallet", "action": null, "wait_for": 0, "expect": 0, "save": ["wallet"]})
    );
    assert_eq!(files[1]["file"], "tests/fixtures/invalid.toml");
    assert_eq!(files[1]["problems"].as_array().unwrap().len(), 2);
    assert!(files[1].get("steps").is_none());
}

#[test]
fn reports_invalid_extension_and_unreadable_file() {
    let output = heph(&[
        "check",
        "docs/scenario-format.md",
        "tests/fixtures/missing.toml",
        "--json",
    ]);
    assert_eq!(output.status.code(), Some(2));
    let report: Value = serde_json::from_slice(&output.stdout).unwrap();
    assert!(
        report["files"][0]["problems"][0]
            .as_str()
            .unwrap()
            .contains("must have the .toml extension")
    );
    assert!(
        report["files"][1]["problems"][0]
            .as_str()
            .unwrap()
            .contains("Cannot read scenario file")
    );
}

fn heph(args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_heph"))
        .current_dir(env!("CARGO_MANIFEST_DIR"))
        .args(args)
        .output()
        .unwrap()
}
