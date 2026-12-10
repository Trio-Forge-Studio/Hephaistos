use std::{
    io::{self, BufRead, BufReader, Write},
    path::Path,
    process::{Child, ChildStdin, ChildStdout, Command, Stdio},
};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::{Case, Expected, Report, Result, Suite, check_report, forge};

const BOOT_TOKEN: &str = "boot-progress";

struct Client {
    child: Child,
    input: ChildStdin,
    output: BufReader<ChildStdout>,
}

#[derive(Serialize)]
pub(super) struct Evidence {
    ping_before_result: Option<bool>,
    progress: Vec<Progress>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Progress {
    progress_token: String,
    progress: u64,
    message: String,
}

struct ScenarioReply {
    result: Value,
    evidence: Evidence,
    problems: Vec<String>,
}

impl Suite {
    pub(super) fn mcp(&mut self) -> Result<()> {
        let mut client = Client::start(&self.heph, &self.engine)?;
        let run = (|| {
            client.initialize()?;
            self.mcp_case(
                &mut client,
                "mcp cold boot, kept",
                "scenarios/boot.toml",
                true,
                true,
            )?;
            self.mcp_case(
                &mut client,
                "mcp warm loop",
                "scenarios/loop.toml",
                false,
                false,
            )
        })();
        let closed = client.finish();
        run.and(closed)
    }

    fn mcp_case(
        &mut self,
        client: &mut Client,
        label: &str,
        scenario: &str,
        keep: bool,
        cold: bool,
    ) -> Result<()> {
        self.guard_studio()?;
        let expected = Expected::pass(cold);
        let mut case = Case::new(label, expected);
        let ScenarioReply {
            mut result,
            evidence,
            problems,
        } = client.scenario(scenario, &self.game, keep, cold)?;
        case.problems = problems;
        if result["isError"] != false {
            case.problems.push("Expected isError to be false.".into());
        }
        let structured = result["structuredContent"].take();
        let report = Report::deserialize(&structured)?;
        if report.session_started {
            self.studio = forge::guard(&self.game)?;
        }
        if cold {
            for step in &report.steps {
                let expected_message = format!("{} {}", step.id, step.state);
                if !evidence
                    .progress
                    .iter()
                    .any(|event| event.message == expected_message)
                {
                    case.problems
                        .push(format!("No progress notification for step {:?}.", step.id));
                }
            }
            if evidence.ping_before_result != Some(true) {
                case.problems
                    .push("Ping did not get an empty result before the scenario reply.".into());
            }
        }
        if let Err(error) = check_report(&report, &structured, keep, expected, &mut case.problems) {
            case.problems.push(error.to_string());
        }
        case.report = Some(report);
        case.mcp = Some(evidence);
        self.record(case);
        Ok(())
    }
}

impl Client {
    fn start(heph: &Path, engine: &Path) -> Result<Self> {
        let mut child = Command::new(heph)
            .arg("mcp")
            .current_dir(engine)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()?;
        let (Some(input), Some(output)) = (child.stdin.take(), child.stdout.take()) else {
            let _ = child.wait();
            return Err("Cannot open the MCP stdio pipes.".into());
        };
        Ok(Self {
            child,
            input,
            output: BufReader::new(output),
        })
    }

    fn initialize(&mut self) -> Result<()> {
        self.send(json!({
            "jsonrpc": "2.0", "id": "init", "method": "initialize",
            "params": {
                "protocolVersion": "2025-06-18", "capabilities": {},
                "clientInfo": {"name": "heph accept", "version": env!("CARGO_PKG_VERSION")}
            }
        }))?;
        let message = self.read()?;
        if message["id"] != "init" || message["result"]["protocolVersion"] != "2025-06-18" {
            return Err(format!("Unexpected MCP initialize reply. {message}").into());
        }
        self.send(json!({"jsonrpc": "2.0", "method": "notifications/initialized"}))
    }

    fn scenario(
        &mut self,
        scenario: &str,
        game: &Path,
        keep: bool,
        probe: bool,
    ) -> Result<ScenarioReply> {
        let mut call = json!({
            "jsonrpc": "2.0", "id": scenario, "method": "tools/call",
            "params": {"name": "scenario", "arguments": {"scenario": scenario, "game": game, "keep": keep}}
        });
        if probe {
            call["params"]["_meta"] = json!({"progressToken": BOOT_TOKEN});
        }
        self.send(call)?;
        if probe {
            self.send(json!({"jsonrpc": "2.0", "id": "ping", "method": "ping"}))?;
        }
        let mut evidence = Evidence {
            ping_before_result: probe.then_some(false),
            progress: Vec::new(),
        };
        let mut problems = Vec::new();
        loop {
            let mut message = self.read()?;
            if message["id"] == scenario {
                if let Some(result) = message.get_mut("result") {
                    return Ok(ScenarioReply {
                        result: result.take(),
                        evidence,
                        problems,
                    });
                }
                return Err(format!(
                    "The scenario tool returned an RPC error. {}",
                    message["error"]
                )
                .into());
            }
            if probe && message["id"] == "ping" && message["result"] == json!({}) {
                evidence.ping_before_result = Some(true);
            } else if probe && message["method"] == "notifications/progress" {
                let event: Progress = serde_json::from_value(message["params"].take())?;
                let previous = evidence.progress.last().map_or(0, |event| event.progress);
                if event.progress_token != BOOT_TOKEN
                    || event.progress <= previous
                    || event.message.is_empty()
                {
                    problems.push("Invalid progress token, count, or message.".into());
                }
                evidence.progress.push(event);
            } else {
                problems.push(format!(
                    "Unexpected MCP message during the scenario call. {message}"
                ));
            }
        }
    }

    fn send(&mut self, message: Value) -> Result<()> {
        writeln!(self.input, "{message}")?;
        self.input.flush()?;
        Ok(())
    }

    fn read(&mut self) -> Result<Value> {
        let mut line = String::new();
        if self.output.read_line(&mut line)? == 0 {
            return Err("MCP stdout closed before the reply.".into());
        }
        let message: Value = serde_json::from_str(&line)?;
        if message["jsonrpc"] != "2.0" {
            return Err("Expected a JSON-RPC 2.0 message on MCP stdout.".into());
        }
        Ok(message)
    }

    fn finish(self) -> Result<()> {
        let Self {
            mut child,
            input,
            mut output,
        } = self;
        drop(input);
        let remaining = io::copy(&mut output, &mut io::sink());
        let status = child.wait()?;
        if !status.success() {
            return Err(format!("heph mcp exited with {status}.").into());
        }
        if remaining? != 0 {
            return Err("heph mcp sent unexpected output during shutdown.".into());
        }
        Ok(())
    }
}
