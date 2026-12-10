use std::path::PathBuf;

use serde::Deserialize;
use serde_json::{Value, json};

use crate::replay::{self, Progress, Request};

use super::{CallContext, Reply, RpcError, Tool};

pub(super) const TOOL: Tool = Tool {
    name: "scenario",
    description: "Replay a game scenario in a hidden Roblox Studio and return the verdict and evidence. PASS means the game met the scenario's expectations. FAIL means the game was wrong: an expectation was false or a game script errored. INCONCLUSIVE means the replay proved nothing. A replay from a closed Studio takes about 40 seconds.",
    input_schema,
    output_schema,
    run,
};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Arguments {
    scenario: PathBuf,
    game: PathBuf,
    #[serde(default)]
    keep: bool,
}

fn input_schema() -> Value {
    json!({
        "type": "object",
        "required": ["scenario", "game"],
        "additionalProperties": false,
        "properties": {
            "scenario": {
                "type": "string",
                "description": "Path to a scenario file, or a bare name for <game>/scenarios/<name>.toml."
            },
            "game": {
                "type": "string",
                "description": "Game project folder. Relative paths start at the server's working directory."
            },
            "keep": {
                "type": "boolean",
                "default": false,
                "description": "Leave the Studio session open for the next replay."
            }
        }
    })
}

fn output_schema() -> Value {
    json!({
        "type": "object",
        "required": ["verdict"],
        "properties": {
            "verdict": {"type": "string", "enum": ["PASS", "FAIL", "INCONCLUSIVE"]}
        }
    })
}

fn run(arguments: Value, context: &mut CallContext<'_>) -> Reply {
    let Arguments {
        scenario,
        game,
        keep,
    } = serde_json::from_value(arguments).map_err(RpcError::invalid_params)?;
    let (report, kept_session) = replay::replay_with_session(
        Request {
            scenario,
            game,
            keep,
        },
        |event| {
            context.progress(|| match event {
                Progress::Waiting(status) => match &status.holder {
                    Some(holder) => {
                        format!("Waiting for the playtest slot held by {}", holder.label)
                    }
                    None => "Waiting for the playtest slot".into(),
                },
                Progress::Step(step) => format!("{} {}", step.id, step.state),
            });
        },
    );
    context.kept_session = kept_session;
    let structured = serde_json::to_value(&report).map_err(RpcError::internal)?;
    Ok(json!({
        "structuredContent": structured,
        "content": [{"type": "text", "text": report.to_string()}],
        "isError": false
    }))
}
