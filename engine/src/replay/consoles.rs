use std::{
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use crate::{
    scenario::Side,
    studio::{LogEntry, StepTools, Studio},
};

use super::{ConsoleProof, Reason, ReasonCode, ScriptError, luau};

const MARKER_TIMEOUT: Duration = Duration::from_secs(5);

pub(super) fn window_start() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0.0, |time| time.as_secs_f64() - 1.0)
}

pub(super) struct Read {
    pub proof: ConsoleProof,
    pub errors: Vec<ScriptError>,
    pub reasons: Vec<Reason>,
}

/// MCP merges the edit and runtime logs without peer labels. An edit-side error
/// during the playtest window counts as a script error too. The read happens before the
/// playtest stops, because Studio drops the runtime logs at the stop. An error that a
/// script raises while the playtest stops is never read.
pub(super) fn read(studio: &mut Studio, started: f64) -> Read {
    let mut reasons = Vec::new();
    let mut token = [0; 16];
    if let Err(error) = getrandom::fill(&mut token) {
        reasons.push(Reason::new(
            ReasonCode::ConsolesNotRead,
            format!("Cannot make a log marker. {error}"),
        ));
    }
    let marker = format!(
        "heph-console-{}",
        token
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect::<String>()
    );
    let server = format!("{marker} server");
    let client = format!("{marker} client");
    for (side, marker) in [(Side::Server, &server), (Side::Client, &client)] {
        let source = luau::with_args(include_str!("luau/marker.luau"), &[luau::quote(marker)]);
        if let Err(error) = studio.evaluate(side, &source, MARKER_TIMEOUT) {
            reasons.push(Reason::new(
                ReasonCode::StudioToolFailed,
                format!("Cannot write the {side:?} marker. {error}"),
            ));
        }
    }
    let start = Instant::now();
    let mut seen_server = false;
    let mut seen_client = false;
    let mut cursor = None;
    let mut entries = Vec::new();
    let mut dropped = 0;
    let mut last_error = None;
    loop {
        let remaining = MARKER_TIMEOUT.saturating_sub(start.elapsed());
        if remaining.is_zero() {
            break;
        }
        // A tail or filter discards entries even though the cursor advances past them.
        match studio.logs(cursor.as_deref(), None, remaining) {
            Ok(read) => {
                last_error = (!read.peer_errors.is_empty())
                    .then(|| format!("Peer errors: {:?}", read.peer_errors));
                dropped = dropped.max(read.total_dropped);
                for entry in read.entries.into_iter().filter(|entry| entry.ts >= started) {
                    seen_server |= entry.message == server;
                    seen_client |= entry.message == client;
                    entries.push(entry);
                }
                cursor = Some(read.next_cursor);
                if seen_server && seen_client && last_error.is_none() {
                    break;
                }
            }
            Err(error) => last_error = Some(error.to_string()),
        }
        thread::sleep(
            Duration::from_millis(100).min(MARKER_TIMEOUT.saturating_sub(start.elapsed())),
        );
    }
    if dropped > 0 {
        reasons.push(Reason::new(
            ReasonCode::ConsolesNotRead,
            format!("Studio reported {dropped} dropped console entries."),
        ));
    }
    if !seen_server || !seen_client || last_error.is_some() {
        let missing: Vec<_> = [("server", seen_server), ("client", seen_client)]
            .into_iter()
            .filter_map(|(side, seen)| (!seen).then_some(side))
            .collect();
        let message = if missing.is_empty() {
            format!(
                "The console read was incomplete. {}",
                last_error.unwrap_or_default()
            )
        } else {
            format!(
                "The {} console marker(s) did not arrive within five seconds. {}",
                missing.join(" and "),
                last_error.unwrap_or_default()
            )
        };
        reasons.push(Reason::new(ReasonCode::ConsolesNotRead, message.trim()));
    }
    entries.sort_by(|a, b| a.ts.total_cmp(&b.ts));
    Read {
        proof: ConsoleProof {
            server_marker: seen_server,
            client_marker: seen_client,
            entries: entries.len(),
            dropped,
        },
        errors: script_errors(entries),
        reasons,
    }
}

fn script_errors(entries: Vec<LogEntry>) -> Vec<ScriptError> {
    let mut errors = Vec::new();
    let mut entries = entries.into_iter().peekable();
    while let Some(entry) = entries.next() {
        if matches!(entry.level.as_str(), "OUT" | "INFO" | "WARN") {
            continue;
        }
        let mut stack = Vec::new();
        if entries
            .next_if(|next| next.level == "INFO" && next.message == "Stack Begin")
            .is_some()
        {
            while let Some(line) = entries.next_if(|next| next.level == "INFO") {
                if line.message == "Stack End" {
                    break;
                }
                stack.push(line.message);
            }
        }
        errors.push(ScriptError {
            message: entry.message,
            stack,
        });
    }
    errors
}
