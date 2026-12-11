use std::{
    fmt,
    io::{BufRead, BufReader, Write},
    path::Path,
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

/// How long a Studio may take to register with the bridge.
const REGISTER: Duration = Duration::from_secs(90);

/// How long a replay looks for the tag of its session before it takes the only untagged
/// Studio. A plugin connects again within a few seconds after the bridge restarts.
const TAG_SEARCH: Duration = Duration::from_secs(15);

/// The name of the object that marks the Studio of one Forge session. It is not archivable,
/// so a save of the place drops it, and a playtest does not copy it.
const TAG: &str = "HEPH_SESSION";

/// An MCP connection bound to the Studio of one Forge session. Several Studios can run
/// at once, and each replay drives only its own.
pub struct Studio {
    rpc: Rpc,
    instance: String,
}

impl Studio {
    /// Start a robloxstudio-mcp server for this process, through the shared bridge, bound to
    /// no Studio yet.
    pub fn start() -> Result<Self, ToolError> {
        let entry = crate::bridge::entry()?;
        crate::bridge::ensure();
        Ok(Self {
            rpc: Rpc::start(&entry)?,
            instance: String::new(),
        })
    }

    /// Bind to the Studio of the game's running Forge session.
    pub fn connect(game: &Path) -> Result<Self, ToolError> {
        let session = crate::forge::status(game)
            .map_err(|error| ToolError::Tool(error.to_string()))?
            .and_then(|status| status.session_id)
            .ok_or_else(|| ToolError::Tool("No Forge session runs for this game.".into()))?;
        let mut studio = Self::start()?;
        studio.bind_existing(&session)?;
        Ok(studio)
    }

    /// The robloxstudio-mcp id of the Studio this connection drives, empty while unbound.
    pub fn instance(&self) -> &str {
        &self.instance
    }

    /// The ids of the Studios that are connected to the bridge now.
    pub fn instance_ids(&mut self) -> Result<Vec<String>, ToolError> {
        #[derive(Deserialize)]
        struct Instances {
            instances: Vec<Instance>,
        }
        #[derive(Deserialize)]
        struct Instance {
            id: String,
        }
        let rows: Instances =
            self.call_json("get_connected_instances", json!({}), REQUEST_TIMEOUT)?;
        Ok(rows.instances.into_iter().map(|row| row.id).collect())
    }

    /// Bind to the one untagged Studio that registered since `before` was read, and tag it
    /// with the Forge session. The caller holds the launch of the queue, so no other replay
    /// starts a Studio meanwhile. A Studio that carries a tag belongs to another session: it
    /// connected again after the bridge restarted, and the replay leaves it alone.
    pub fn bind_new(&mut self, before: &[String], session: &str) -> Result<(), ToolError> {
        let start = Instant::now();
        let mut tagged: Vec<String> = Vec::new();
        while start.elapsed() < REGISTER {
            let mut new = Vec::new();
            for id in self.instance_ids()? {
                if before.contains(&id) || tagged.contains(&id) {
                    continue;
                }
                // A Studio that does not answer yet is read again on the next round.
                match self.execute_on(Some(&id), "edit", &read_tag(), REQUEST_TIMEOUT) {
                    Ok(tag) if tag.is_empty() => new.push(id),
                    Ok(_) => tagged.push(id),
                    Err(_) => {}
                }
            }
            match new.as_slice() {
                [] => thread::sleep(Duration::from_millis(250)),
                [id] => {
                    self.instance.clone_from(id);
                    return self.tag(session);
                }
                ids => {
                    return Err(ToolError::Tool(format!(
                        "{} Studios registered during the launch, so the replay cannot tell which one it started. Close the Studios that no replay started.",
                        ids.len()
                    )));
                }
            }
        }
        Err(ToolError::Tool(
            "The launched Studio did not register within 90 seconds.".into(),
        ))
    }

    /// Bind to the Studio that carries the tag of the Forge session. A Studio that Forge
    /// opened outside heph has no tag, and the replay takes it when it is the only Studio.
    pub fn bind_existing(&mut self, session: &str) -> Result<(), ToolError> {
        let start = Instant::now();
        let mut seen = 0;
        while start.elapsed() < REGISTER {
            let ids = self.instance_ids()?;
            seen = ids.len();
            let mut untagged = Vec::new();
            for id in &ids {
                // A Studio that closed a moment ago stays listed until the bridge drops it,
                // and does not answer. Its round is skipped.
                let Ok(tag) = self.execute_on(Some(id), "edit", &read_tag(), REQUEST_TIMEOUT)
                else {
                    continue;
                };
                if tag == session {
                    self.instance.clone_from(id);
                    return Ok(());
                }
                if tag.is_empty() {
                    untagged.push(id.clone());
                }
            }
            if start.elapsed() >= TAG_SEARCH
                && let ([id], 1) = (untagged.as_slice(), ids.len())
            {
                self.instance.clone_from(id);
                return self.tag(session);
            }
            thread::sleep(Duration::from_millis(500));
        }
        Err(ToolError::Tool(format!(
            "No Studio carries the tag of Forge session {session}, and {seen} Studios are connected. Close the Studio of this game and replay again."
        )))
    }

    fn tag(&mut self, session: &str) -> Result<(), ToolError> {
        if !session
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || ch == '-')
        {
            return Err(ToolError::Tool(format!(
                "Unexpected Forge session id {session:?}."
            )));
        }
        let code = format!(
            "local tag = game:FindFirstChild(\"{TAG}\")\n\
             if tag == nil then\n\
             \ttag = Instance.new(\"Configuration\")\n\
             \ttag.Name = \"{TAG}\"\n\
             \ttag.Archivable = false\n\
             \ttag.Parent = game\n\
             end\n\
             tag:SetAttribute(\"SessionId\", \"{session}\")\n\
             return \"tagged\""
        );
        self.execute("edit", &code, REQUEST_TIMEOUT).map(drop)
    }

    fn call(&mut self, tool: &str, args: Value, timeout: Duration) -> Result<ToolReply, ToolError> {
        let instance = (!self.instance.is_empty()).then(|| self.instance.clone());
        self.call_on(instance.as_deref(), tool, args, timeout)
    }

    fn call_on(
        &mut self,
        instance: Option<&str>,
        tool: &str,
        mut args: Value,
        timeout: Duration,
    ) -> Result<ToolReply, ToolError> {
        if let Some(instance) = instance {
            args["instance_id"] = json!(instance);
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
        let instance = (!self.instance.is_empty()).then(|| self.instance.clone());
        self.execute_on(instance.as_deref(), target, code, timeout)
    }

    fn execute_on(
        &mut self,
        instance: Option<&str>,
        target: &str,
        code: &str,
        timeout: Duration,
    ) -> Result<String, ToolError> {
        let tool = "execute_luau";
        let reply = self.call_on(
            instance,
            tool,
            json!({"target": target, "code": code}),
            timeout,
        )?;
        if reply.is_error {
            return Err(ToolError::Tool(format!("{tool}: {}", reply.text())));
        }
        let value: Value = serde_json::from_value(reply.value(tool)?)
            .map_err(|error| ToolError::Tool(format!("Invalid {tool} reply. {error}")))?;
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

fn read_tag() -> String {
    format!(
        "local tag = game:FindFirstChild(\"{TAG}\")\n\
         return if tag then tostring(tag:GetAttribute(\"SessionId\") or \"\") else \"\""
    )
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
