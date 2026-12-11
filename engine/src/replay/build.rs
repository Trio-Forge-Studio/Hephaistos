use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    path::{Path, PathBuf},
    thread,
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::{forge, studio::Studio};

use super::{BuildProof, Reason, ReasonCode, luau};

const EDIT_SYNC: Duration = Duration::from_secs(10);
const TOOL_TIMEOUT: Duration = Duration::from_secs(10);

/// The least time one comparison of the edit peer gets. The last comparison before
/// `EDIT_SYNC` ends would otherwise get only the time left, end on its deadline, and hide
/// the difference that it was about to report.
const COMPARE_AT_LEAST: Duration = Duration::from_secs(3);

/// The class and the source hash of one script. A `Script` that replaces a `ModuleScript`
/// with the same name and source is a different script.
#[derive(Deserialize, Eq, PartialEq, Serialize)]
struct Script {
    class: String,
    hash: String,
}

type Fingerprint = BTreeMap<Vec<String>, Script>;

/// Fingerprints compare script paths, classes and source bytes. Models, values, and
/// properties synced by Rojo are outside this proof.
pub(super) struct Snapshot {
    started_at: String,
    disk: Fingerprint,
    studio: Fingerprint,
    services: Vec<String>,
}

impl Snapshot {
    pub(super) fn read(game: &Path) -> Result<Self, Reason> {
        let build = forge::fresh_status(game)
            .map_err(|error| Reason::new(ReasonCode::SessionFailed, error))?
            .services
            .compiler
            .last_build
            .ok_or_else(|| {
                Reason::new(ReasonCode::BuildHasErrors, "Forge has no completed build.")
            })?;
        if build.errors != 0 {
            return Err(Reason::new(
                ReasonCode::BuildHasErrors,
                format!(
                    "The Forge build started at {} has {} errors.",
                    build.started_at, build.errors
                ),
            ));
        }
        let (disk, studio) = disk(game).map_err(|error| {
            Reason::new(
                ReasonCode::PlaceNotCurrentBuild,
                format!("Cannot fingerprint the build on disk. {error}"),
            )
        })?;
        let services = disk
            .keys()
            .filter_map(|path| path.first())
            .cloned()
            .collect::<BTreeSet<_>>();
        Ok(Self {
            started_at: build.started_at,
            disk,
            studio,
            services: services.into_iter().collect(),
        })
    }

    pub(super) fn describe(&self) -> Result<BuildProof, Reason> {
        let canonical = serde_json::to_vec(&self.disk.iter().collect::<Vec<_>>())
            .map_err(|error| Reason::new(ReasonCode::PlaceNotCurrentBuild, error))?;
        Ok(BuildProof {
            started_at: Some(self.started_at.clone()),
            script_count: Some(self.disk.len()),
            digest: Some(hash(&canonical)),
            ..BuildProof::default()
        })
    }

    pub(super) fn prove_edit(&self, studio: &mut Studio) -> Result<(), Reason> {
        let start = Instant::now();
        loop {
            let remaining = EDIT_SYNC.saturating_sub(start.elapsed());
            match self.compare(studio, "edit", remaining.max(COMPARE_AT_LEAST), true) {
                Err(reason) if start.elapsed() < EDIT_SYNC => {
                    let remaining = EDIT_SYNC.saturating_sub(start.elapsed());
                    if remaining <= Duration::from_millis(150) {
                        return Err(reason);
                    }
                    thread::sleep(Duration::from_millis(150));
                }
                result => return result,
            }
        }
    }

    pub(super) fn prove_play(&self, studio: &mut Studio) -> Result<(), Reason> {
        self.compare(studio, "server", TOOL_TIMEOUT, false)
    }

    fn compare(
        &self,
        studio: &mut Studio,
        target: &str,
        timeout: Duration,
        exact: bool,
    ) -> Result<(), Reason> {
        let services = if exact {
            "nil".to_owned()
        } else {
            luau::strings(self.services.iter().map(String::as_str))
        };
        let code = luau::with_args(include_str!("luau/fingerprint.luau"), &[services]);
        let actual: Fingerprint = (|| {
            let reply = studio
                .execute(target, &code, timeout)
                .map_err(|error| error.to_string())?;
            let rows: Vec<Row> = serde_json::from_str(&reply).map_err(|error| error.to_string())?;
            let mut ids = Fingerprint::new();
            for row in rows {
                insert(&mut ids, row.path, row.script)?;
            }
            Ok::<_, String>(ids)
        })()
        .map_err(|error| {
            Reason::new(
                ReasonCode::PlaceNotCurrentBuild,
                format!("Cannot fingerprint scripts on the {target} peer. {error}"),
            )
        })?;
        match difference(&self.studio, &actual, exact) {
            Some(summary) => Err(Reason::new(
                ReasonCode::PlaceNotCurrentBuild,
                format!("The {target} peer differs from disk. {summary}"),
            )),
            None => Ok(()),
        }
    }

    pub(super) fn prove_unchanged(&self, game: &Path) -> Result<(), Reason> {
        let now = Self::read(game)
            .map_err(|reason| Reason::new(ReasonCode::BuildChangedDuringReplay, reason.message))?;
        if now.started_at != self.started_at {
            return Err(Reason::new(
                ReasonCode::BuildChangedDuringReplay,
                format!(
                    "The Forge build started at {} before the replay and {} afterwards.",
                    self.started_at, now.started_at
                ),
            ));
        }
        if let Some(summary) = difference(&self.disk, &now.disk, true) {
            return Err(Reason::new(ReasonCode::BuildChangedDuringReplay, summary));
        }
        Ok(())
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Node {
    name: String,
    class_name: String,
    #[serde(default)]
    file_paths: Vec<PathBuf>,
    #[serde(default)]
    children: Vec<Node>,
}

#[derive(Deserialize)]
struct Row {
    path: Vec<String>,
    #[serde(flatten)]
    script: Script,
}

fn disk(game: &Path) -> Result<(Fingerprint, Fingerprint), String> {
    let response = forge::command("rojo")
        .current_dir(game)
        .args(["sourcemap", "default.project.json"])
        .output()
        .map_err(|error| format!("Cannot run rojo sourcemap. {error}"))?;
    if !response.status.success() {
        return Err(format!(
            "rojo sourcemap failed. {}",
            String::from_utf8_lossy(&response.stderr).trim()
        ));
    }
    let root: Node = serde_json::from_slice(&response.stdout).map_err(|error| error.to_string())?;
    let mut disk = Fingerprint::new();
    let mut studio = Fingerprint::new();
    for service in root.children {
        walk(game, &service, &mut Vec::new(), &mut disk, &mut studio)?;
    }
    Ok((disk, studio))
}

fn walk(
    game: &Path,
    node: &Node,
    path: &mut Vec<String>,
    disk: &mut Fingerprint,
    studio: &mut Fingerprint,
) -> Result<(), String> {
    path.push(node.name.clone());
    if matches!(
        node.class_name.as_str(),
        "ModuleScript" | "Script" | "LocalScript"
    ) {
        let mut sources = node.file_paths.iter().filter(|file| {
            matches!(
                file.extension().and_then(|ext| ext.to_str()),
                Some("luau" | "lua")
            )
        });
        let file = sources
            .next()
            .filter(|_| sources.next().is_none())
            .ok_or_else(|| format!("Script {path:?} needs exactly one Luau source file."))?;
        let file = game.join(file);
        let bytes =
            fs::read(&file).map_err(|error| format!("Cannot read {}. {error}", file.display()))?;
        let script = |hash| Script {
            class: node.class_name.clone(),
            hash,
        };
        insert(disk, path.clone(), script(hash(&bytes)))?;
        insert(studio, path.clone(), script(hash_studio_source(&bytes)))?;
    }
    for child in &node.children {
        walk(game, child, path, disk, studio)?;
    }
    path.pop();
    Ok(())
}

fn insert(scripts: &mut Fingerprint, path: Vec<String>, script: Script) -> Result<(), String> {
    if scripts.contains_key(&path) {
        return Err(format!("Multiple scripts have path {path:?}."));
    }
    scripts.insert(path, script);
    Ok(())
}

fn hash(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

// Studio exposes Source with LF line endings. The disk digest still hashes raw bytes.
fn hash_studio_source(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    for line in bytes.split_inclusive(|byte| *byte == b'\n') {
        if let Some(content) = line.strip_suffix(b"\r\n") {
            hasher.update(content);
            hasher.update(b"\n");
        } else {
            hasher.update(line);
        }
    }
    format!("{:x}", hasher.finalize())
}

fn difference(expected: &Fingerprint, actual: &Fingerprint, exact: bool) -> Option<String> {
    let missing: Vec<_> = expected
        .keys()
        .filter(|path| !actual.contains_key(*path))
        .collect();
    let extra: Vec<_> = actual
        .keys()
        .filter(|path| exact && !expected.contains_key(*path))
        .collect();
    let changed: Vec<_> = expected
        .iter()
        .filter_map(|(path, script)| {
            actual
                .get(path)
                .is_some_and(|got| script != got)
                .then_some(path)
        })
        .collect();
    if missing.is_empty() && extra.is_empty() && changed.is_empty() {
        return None;
    }
    let sample = |paths: &[&Vec<String>]| format!("{:?}", &paths[..paths.len().min(3)]);
    Some(format!(
        "{} missing {}, {} extra {}, {} different {}.",
        missing.len(),
        sample(&missing),
        extra.len(),
        sample(&extra),
        changed.len(),
        sample(&changed),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn studio_projection_normalizes_crlf_without_changing_the_disk_digest() {
        let disk = b"local a = 1\r\nreturn a\r\n";
        assert_eq!(hash_studio_source(disk), hash(b"local a = 1\nreturn a\n"));
        assert_ne!(hash(disk), hash_studio_source(disk));
        assert_ne!(hash_studio_source(disk), hash(b"local a = 2\nreturn a\n"));
    }

    #[test]
    fn a_script_of_another_class_with_the_same_source_differs() {
        let one = |class: &str| {
            Fingerprint::from([(
                vec!["ServerScriptService".to_owned(), "main".to_owned()],
                Script {
                    class: class.to_owned(),
                    hash: hash(b"return 1\n"),
                },
            )])
        };
        assert_eq!(difference(&one("Script"), &one("Script"), true), None);
        let summary = difference(&one("Script"), &one("ModuleScript"), true).unwrap();
        assert!(summary.contains("1 different"), "{summary}");
    }
}
