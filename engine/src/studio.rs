use std::{
    env, fmt,
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Child, Stdio},
    sync::mpsc::{self, Receiver, Sender},
    thread,
    time::{Duration, Instant},
};

use base64::{Engine, engine::general_purpose::STANDARD};
use serde::{Deserialize, de::DeserializeOwned};
use serde_json::{Value, json};

use crate::{forge::command, scenario::Side};

const REQUEST_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Debug)]
pub enum ToolError {
    Runtime(String),
    Tool(String),
}

impl fmt::Display for ToolError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Runtime(message) | Self::Tool(message) => formatter.write_str(message),
        }
    }
}

impl std::error::Error for ToolError {}

/// The synchronous Studio operations used during a step.
pub trait StepTools {
    fn evaluate(&mut self, side: Side, code: &str, timeout: Duration) -> Result<String, ToolError>;
    fn click(&mut self, x: i32, y: i32, timeout: Duration) -> Result<(), ToolError>;
    fn press(&mut self, key: &str, hold: Duration, timeout: Duration) -> Result<(), ToolError>;
    fn screenshot(&mut self, timeout: Duration) -> Result<Vec<u8>, ToolError>;
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ToolReply {
    #[serde(default)]
    is_error: bool,
    structured_content: Option<Value>,
    content: Vec<Content>,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
enum Content {
    Text {
        text: String,
    },
    Image {
        data: String,
        #[serde(rename = "mimeType")]
        mime_type: String,
    },
    #[serde(other)]
    Other,
}

impl ToolReply {
    fn value(&self, tool: &str) -> Result<Value, ToolError> {
        self.structured_content
            .clone()
            .or_else(|| serde_json::from_str(&self.text()).ok())
            .ok_or_else(|| ToolError::Tool(format!("{tool}: {}", self.text())))
    }

    fn text(&self) -> String {
        self.content
            .iter()
            .filter_map(|part| match part {
                Content::Text { text } => Some(text.as_str()),
                _ => None,
            })
            .collect::<Vec<_>>()
            .join("\n")
    }
}

struct Rpc {
    child: Child,
    send: Sender<Value>,
    receive: Receiver<Result<String, String>>,
    id: u64,
}

impl Rpc {
    fn start(entry: &Path) -> Result<Self, ToolError> {
        let mut child = command("node")
            .arg(entry)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|error| ToolError::Tool(format!("Cannot start robloxstudio-mcp. {error}")))?;
        let result = (|| {
            let mut input = child
                .stdin
                .take()
                .ok_or_else(|| ToolError::Tool("MCP stdin is missing.".into()))?;
            let output = child
                .stdout
                .take()
                .ok_or_else(|| ToolError::Tool("MCP stdout is missing.".into()))?;
            let (send, messages) = mpsc::channel::<Value>();
            let (lines, receive) = mpsc::channel();
            thread::Builder::new()
                .name("studio-mcp-input".into())
                .spawn(move || {
                    for message in messages {
                        if writeln!(input, "{message}")
                            .and_then(|()| input.flush())
                            .is_err()
                        {
                            break;
                        }
                    }
                })?;
            thread::Builder::new()
                .name("studio-mcp-output".into())
                .spawn(move || {
                    for line in BufReader::new(output).lines() {
                        if lines.send(line.map_err(|error| error.to_string())).is_err() {
                            break;
                        }
                    }
                })?;
            Ok((send, receive))
        })();
        let (send, receive) = match result {
            Ok(channels) => channels,
            Err(error) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(error);
            }
        };
        let mut rpc = Self {
            child,
            send,
            receive,
            id: 0,
        };
        let initialized: Value = rpc.request(
            "initialize",
            json!({
                "protocolVersion": "2025-06-18", "capabilities": {},
                "clientInfo": {"name": "heph", "version": env!("CARGO_PKG_VERSION")}
            }),
            REQUEST_TIMEOUT,
        )?;
        if initialized["protocolVersion"] != "2025-06-18" {
            return Err(ToolError::Tool(format!(
                "Unsupported MCP protocol version: {}",
                initialized["protocolVersion"]
            )));
        }
        rpc.send(json!({"jsonrpc": "2.0", "method": "notifications/initialized"}))?;
        Ok(rpc)
    }

    fn send(&self, message: Value) -> Result<(), ToolError> {
        self.send
            .send(message)
            .map_err(|_| ToolError::Tool("MCP stdin closed.".into()))
    }

    fn request<T: DeserializeOwned>(
        &mut self,
        method: &str,
        params: Value,
        timeout: Duration,
    ) -> Result<T, ToolError> {
        let started = Instant::now();
        self.id += 1;
        self.send(json!({"jsonrpc": "2.0", "id": self.id, "method": method, "params": params}))?;
        loop {
            let line = self
                .receive
                .recv_timeout(timeout.saturating_sub(started.elapsed()))
                .map_err(|error| ToolError::Tool(format!("{method}: {error}")))?
                .map_err(ToolError::Tool)?;
            let mut message: Value = serde_json::from_str(&line)
                .map_err(|error| ToolError::Tool(format!("Invalid MCP reply. {error}")))?;
            if started.elapsed() > timeout {
                return Err(ToolError::Tool(format!("{method} exceeded its deadline.")));
            }
            if message["id"].as_u64() != Some(self.id) {
                continue;
            }
            if !message["error"].is_null() {
                return Err(ToolError::Tool(format!("{method}: {}", message["error"])));
            }
            return serde_json::from_value(message["result"].take())
                .map_err(|error| ToolError::Tool(format!("Invalid {method} result. {error}")));
        }
    }
}

impl Drop for Rpc {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

impl From<std::io::Error> for ToolError {
    fn from(error: std::io::Error) -> Self {
        Self::Tool(error.to_string())
    }
}

/// An MCP connection bound to the single registered Studio instance.
pub struct Studio {
    rpc: Rpc,
    instance: String,
}

impl Studio {
    pub fn connect() -> Result<Self, ToolError> {
        let entry = env::var_os("HEPH_STUDIO_MCP")
            .map(PathBuf::from)
            .unwrap_or_else(|| {
                Path::new(env!("CARGO_MANIFEST_DIR"))
                    .join("node_modules/@chrrxs/robloxstudio-mcp/dist/index.js")
            });
        if !entry.is_file() {
            return Err(ToolError::Tool(format!(
                "Cannot find robloxstudio-mcp at {}. Run bun install in engine/.",
                entry.display()
            )));
        }
        #[derive(Deserialize)]
        struct Instances {
            instances: Vec<Instance>,
        }
        #[derive(Deserialize)]
        struct Instance {
            id: String,
        }
        let mut studio = Self {
            rpc: Rpc::start(&entry)?,
            instance: String::new(),
        };
        let start = Instant::now();
        let timeout = Duration::from_secs(90);
        while start.elapsed() < timeout {
            let remaining = timeout.saturating_sub(start.elapsed());
            let rows: Instances = studio.call_json(
                "get_connected_instances",
                json!({}),
                remaining.min(REQUEST_TIMEOUT),
            )?;
            match rows.instances.as_slice() {
                [] => thread::sleep(Duration::from_millis(250)),
                [instance] => {
                    studio.instance.clone_from(&instance.id);
                    return Ok(studio);
                }
                instances => {
                    return Err(ToolError::Tool(format!(
                        "Expected one Studio instance. {} registered.",
                        instances.len()
                    )));
                }
            }
        }
        Err(ToolError::Tool(
            "No Studio registered within 90 seconds.".into(),
        ))
    }

    fn call(
        &mut self,
        tool: &str,
        mut args: Value,
        timeout: Duration,
    ) -> Result<ToolReply, ToolError> {
        if !self.instance.is_empty() {
            args["instance_id"] = json!(self.instance);
        }
        self.rpc
            .request(
                "tools/call",
                json!({"name": tool, "arguments": args}),
                timeout,
            )
            .map_err(|error| ToolError::Tool(format!("{tool}: {error}")))
    }

    fn call_json<T: DeserializeOwned>(
        &mut self,
        tool: &str,
        args: Value,
        timeout: Duration,
    ) -> Result<T, ToolError> {
        let result = self.call(tool, args, timeout)?;
        if result.is_error {
            return Err(ToolError::Tool(format!("{tool}: {}", result.text())));
        }
        serde_json::from_value(result.value(tool)?)
            .map_err(|error| ToolError::Tool(format!("Invalid {tool} reply. {error}")))
    }

    pub(crate) fn playtest_running(&mut self) -> Result<bool, ToolError> {
        let result = self.playtest(json!({"action": "status"}), REQUEST_TIMEOUT)?;
        result["running"]
            .as_bool()
            .ok_or_else(|| ToolError::Tool("Missing playtest state.".into()))
    }

    pub(crate) fn start_playtest(&mut self) -> Result<(), ToolError> {
        self.playtest(
            json!({"action": "start", "mode": "play"}),
            Duration::from_secs(100),
        )
        .map(|_| ())
    }

    pub(crate) fn stop_playtest(&mut self) -> Result<(), ToolError> {
        self.playtest(json!({"action": "stop"}), Duration::from_secs(20))
            .map(|_| ())
    }

    fn playtest(&mut self, args: Value, timeout: Duration) -> Result<Value, ToolError> {
        let value: Value = self.call_json("solo_playtest", args, timeout)?;
        require_success("solo_playtest", &value)?;
        Ok(value)
    }

    /// Run plugin Luau, including operations that require access to Script.Source.
    pub fn execute(
        &mut self,
        target: &str,
        code: &str,
        timeout: Duration,
    ) -> Result<String, ToolError> {
        let value: Value = self.call_json(
            "execute_luau",
            json!({"target": target, "code": code}),
            timeout,
        )?;
        require_success("execute_luau", &value)?;
        value["returnValue"]
            .as_str()
            .map(str::to_owned)
            .ok_or_else(|| ToolError::Tool("execute_luau returned no string.".into()))
    }

    pub(crate) fn logs(
        &mut self,
        cursor: Option<&str>,
        tail: Option<u64>,
        timeout: Duration,
    ) -> Result<LogRead, ToolError> {
        let mut args = json!({});
        if let Some(cursor) = cursor {
            args["cursor"] = json!(cursor);
        }
        if let Some(tail) = tail {
            args["tail"] = json!(tail);
        }
        self.call_json("get_runtime_logs", args, timeout)
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LogRead {
    pub entries: Vec<LogEntry>,
    pub total_dropped: u64,
    pub next_cursor: String,
    #[serde(default)]
    pub peer_errors: Vec<Value>,
}

#[derive(Deserialize)]
pub(crate) struct LogEntry {
    pub message: String,
    pub level: String,
    pub ts: f64,
}

fn require_success(tool: &str, value: &Value) -> Result<(), ToolError> {
    if value["success"] == true {
        Ok(())
    } else {
        Err(ToolError::Tool(format!("{tool}: {value}")))
    }
}

impl StepTools for Studio {
    fn evaluate(&mut self, side: Side, code: &str, timeout: Duration) -> Result<String, ToolError> {
        let (tool, args) = match side {
            Side::Server => ("eval_server_runtime", json!({"code": code})),
            Side::Client => (
                "eval_client_runtime",
                json!({"code": code, "target": "client-1"}),
            ),
        };
        let reply = self.call(tool, args, timeout)?;
        let value = reply.value(tool)?;
        if !reply.is_error && value["ok"] == true {
            return value["result"]
                .as_str()
                .map(str::to_owned)
                .ok_or_else(|| ToolError::Tool(format!("{tool} returned no string.")));
        }
        let message = value["error"]
            .as_str()
            .map_or_else(|| value.to_string(), str::to_owned);
        if value["bridge"] == "ok" {
            Err(ToolError::Runtime(message))
        } else {
            Err(ToolError::Tool(format!("{tool}: {message}")))
        }
    }

    fn click(&mut self, x: i32, y: i32, timeout: Duration) -> Result<(), ToolError> {
        let value = self.call_json(
            "simulate_mouse_input",
            json!({
                "action": "click", "x": x, "y": y, "target": "client-1"
            }),
            timeout,
        )?;
        require_success("simulate_mouse_input", &value)
    }

    fn press(&mut self, key: &str, hold: Duration, timeout: Duration) -> Result<(), ToolError> {
        let value = self.call_json("simulate_keyboard_input", json!({
            "action": "tap", "keyCode": key, "duration": hold.as_secs_f64(), "target": "client-1"
        }), timeout)?;
        require_success("simulate_keyboard_input", &value)
    }

    fn screenshot(&mut self, timeout: Duration) -> Result<Vec<u8>, ToolError> {
        let reply = self.call("capture_screenshot", json!({"format": "png"}), timeout)?;
        if !reply.is_error {
            for part in reply.content.iter() {
                if let Content::Image { data, mime_type } = part
                    && mime_type == "image/png"
                {
                    return STANDARD
                        .decode(data)
                        .map_err(|error| ToolError::Tool(format!("Invalid screenshot. {error}")));
                }
            }
        }
        Err(ToolError::Tool(format!(
            "Screenshot returned no PNG. {}",
            reply.text()
        )))
    }
}
