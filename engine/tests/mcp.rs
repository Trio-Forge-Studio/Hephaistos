use std::{
    fs,
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, ChildStdout, Command, Stdio},
    sync::atomic::{AtomicU32, Ordering},
};

use serde_json::{Value, json};

#[test]
fn initializes_and_lists_the_scenario_tool() {
    let mut server = Server::start();
    for (requested, expected) in [
        ("2025-06-18", "2025-06-18"),
        ("2025-03-26", "2025-03-26"),
        ("2024-11-05", "2024-11-05"),
        ("2000-01-01", "2025-06-18"),
    ] {
        server.send(json!({
            "jsonrpc": "2.0", "id": requested, "method": "initialize",
            "params": {"protocolVersion": requested, "capabilities": {}, "clientInfo": {"name": "test", "version": "0"}}
        }));
        assert_eq!(
            server.read(),
            json!({
                "jsonrpc": "2.0", "id": requested,
                "result": {
                    "protocolVersion": expected,
                    "capabilities": {"tools": {}},
                    "serverInfo": {"name": "heph", "version": env!("CARGO_PKG_VERSION")}
                }
            })
        );
    }

    server.send(json!({"jsonrpc": "2.0", "method": "notifications/initialized"}));
    server.send(json!({"jsonrpc": "2.0", "id": 1, "method": "tools/list"}));
    let message = server.read();
    assert_eq!(message["id"], 1);
    let tools = message["result"]["tools"].as_array().unwrap();
    assert_eq!(tools.len(), 1);
    let tool = &tools[0];
    assert_eq!(tool["name"], "scenario");
    let input = &tool["inputSchema"];
    assert_eq!(input["type"], "object");
    assert_eq!(input["required"], json!(["scenario", "game"]));
    assert_eq!(input["properties"]["scenario"]["type"], "string");
    assert_eq!(input["properties"]["game"]["type"], "string");
    assert_eq!(input["properties"]["keep"]["type"], "boolean");
    assert_eq!(input["properties"]["keep"]["default"], false);
    let output = &tool["outputSchema"];
    assert_eq!(output["type"], "object");
    assert_eq!(output["required"], json!(["verdict"]));
    assert_eq!(
        output["properties"]["verdict"]["enum"],
        json!(["PASS", "FAIL", "INCONCLUSIVE"])
    );
    server.finish();
}

#[test]
fn returns_an_inconclusive_report_for_a_missing_scenario() {
    let mut server = Server::start();
    server.send(scenario(1, "missing.toml"));
    let message = server.read();
    assert_eq!(message["id"], 1);
    let result = &message["result"];
    assert_eq!(result["isError"], false);
    let report = &result["structuredContent"];
    assert_eq!(report["verdict"], "INCONCLUSIVE");
    assert_eq!(report["reasons"][0]["code"], "scenario-invalid");
    assert_eq!(report["slot"], Value::Null);
    assert!(!server.dir.join("home/queue").exists());
    let file = server.dir.join(report["report_file"].as_str().unwrap());
    assert!(file.starts_with(server.dir.join("game/.heph/replays")));
    let saved: Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
    assert_eq!(*report, saved);

    let content = result["content"].as_array().unwrap();
    assert_eq!(content.len(), 1);
    assert_eq!(content[0]["type"], "text");
    let text = content[0]["text"].as_str().unwrap();
    assert!(text.starts_with("INCONCLUSIVE missing\n"));
    assert!(text.contains(report["reasons"][0]["message"].as_str().unwrap()));
    assert!(text.contains(" ms total "));
    assert!(text.ends_with(&format!("Report at {}\n", file.display())));
    server.finish();
}

#[test]
fn answers_requests_after_protocol_errors() {
    let mut server = Server::start();
    for (id, method, params, code) in [
        (1, "tools/call", json!({"name": "missing"}), -32602),
        (2, "tools/call", json!({"name": "scenario"}), -32602),
        (
            3,
            "tools/call",
            json!({"name": "scenario", "arguments": {"game": "game", "keep": "yes"}}),
            -32602,
        ),
        (
            4,
            "tools/call",
            json!({"name": "scenario", "arguments": {"scenario": "missing", "game": "game", "keep": "yes"}}),
            -32602,
        ),
        (5, "unknown", json!({}), -32601),
    ] {
        server.send(json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params}));
        let reply = server.read();
        assert_eq!(reply["id"], id);
        assert_eq!(reply["error"]["code"], code);
    }
    server.write_line(b"this is not JSON");
    let reply = server.read();
    assert_eq!(reply["id"], Value::Null);
    assert_eq!(reply["error"]["code"], -32700);

    server.send(json!({"jsonrpc": "2.0", "method": "unknown"}));
    server.send(
        json!({"jsonrpc": "2.0", "method": "notifications/cancelled", "params": {"requestId": 2}}),
    );
    server.send(json!({"jsonrpc": "2.0", "id": "ping", "method": "ping"}));
    assert_eq!(
        server.read(),
        json!({"jsonrpc": "2.0", "id": "ping", "result": {}})
    );
    server.finish();
}

#[test]
fn drains_calls_when_stdin_closes() {
    let mut server = Server::start();
    server.send(scenario(1, "boot"));
    server.send(scenario(2, "loop"));
    server.stdin.take();

    let mut replies = [server.read(), server.read()];
    replies.sort_by_key(|message| message["id"].as_u64().unwrap());
    for (index, (message, name)) in replies.iter().zip(["boot", "loop"]).enumerate() {
        assert_eq!(message["id"], index + 1);
        let report = &message["result"]["structuredContent"];
        assert_eq!(report["verdict"], "INCONCLUSIVE");
        let scenario_file = Path::new(report["scenario_file"].as_str().unwrap());
        assert_eq!(
            scenario_file,
            server
                .dir
                .join("game/scenarios")
                .join(name)
                .with_extension("toml")
        );
    }
    server.finish();
}

fn scenario(id: u32, name: &str) -> Value {
    json!({
        "jsonrpc": "2.0", "id": id, "method": "tools/call",
        "params": {"name": "scenario", "arguments": {"scenario": name, "game": "game"}}
    })
}

struct Server {
    child: Child,
    stdin: Option<ChildStdin>,
    stdout: BufReader<ChildStdout>,
    dir: PathBuf,
}

impl Server {
    fn start() -> Self {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let index = NEXT.fetch_add(1, Ordering::Relaxed);
        let dir = Path::new(env!("CARGO_TARGET_TMPDIR"))
            .join(format!("mcp-{}-{index}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        fs::create_dir(dir.join("game")).unwrap();
        let mut child = Command::new(env!("CARGO_BIN_EXE_heph"))
            .arg("mcp")
            .current_dir(&dir)
            .env("HEPH_HOME", dir.join("home"))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        Self {
            stdin: child.stdin.take(),
            stdout: BufReader::new(child.stdout.take().unwrap()),
            child,
            dir,
        }
    }

    fn write_line(&mut self, line: &[u8]) {
        let stdin = self.stdin.as_mut().unwrap();
        stdin.write_all(line).unwrap();
        stdin.write_all(b"\n").unwrap();
        stdin.flush().unwrap();
    }

    fn send(&mut self, message: Value) {
        self.write_line(message.to_string().as_bytes());
    }

    fn read(&mut self) -> Value {
        let mut line = String::new();
        assert_ne!(
            self.stdout.read_line(&mut line).unwrap(),
            0,
            "MCP stdout closed"
        );
        let message: Value = serde_json::from_str(&line).unwrap();
        assert_eq!(message["jsonrpc"], "2.0", "{line}");
        message
    }

    fn finish(mut self) {
        self.stdin.take();
        let mut line = String::new();
        assert_eq!(self.stdout.read_line(&mut line).unwrap(), 0, "{line}");
        assert_eq!(self.child.wait().unwrap().code(), Some(0));
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        let _ = fs::remove_dir_all(&self.dir);
    }
}
