use std::{
    collections::HashSet,
    io::{self, BufRead, Write},
    sync::{Mutex, PoisonError},
    thread::{self, Scope},
};

use serde::Deserialize;
use serde_json::{Value, json};

use crate::replay::KeptSession;

mod scenario;

const PROTOCOL_VERSION: &str = "2025-06-18";
const TOOLS: &[Tool] = &[scenario::TOOL];

#[derive(Deserialize)]
struct Request {
    jsonrpc: String,
    method: Method,
    #[serde(default)]
    params: Value,
}

#[derive(Deserialize)]
enum Method {
    #[serde(rename = "initialize")]
    Initialize,
    #[serde(rename = "notifications/initialized")]
    Initialized,
    // Cancelling a replay midway could leave Studio in an unknown state.
    #[serde(rename = "notifications/cancelled")]
    Cancelled,
    #[serde(rename = "ping")]
    Ping,
    #[serde(rename = "tools/list")]
    ListTools,
    #[serde(rename = "tools/call")]
    CallTool,
    #[serde(other)]
    Unknown,
}

#[derive(Deserialize)]
struct Call {
    name: String,
    #[serde(default)]
    arguments: Value,
    #[serde(rename = "_meta", default)]
    meta: Meta,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Meta {
    progress_token: Option<Value>,
}

struct RpcError {
    code: i32,
    message: String,
}

type Reply = Result<Value, RpcError>;

struct Tool {
    name: &'static str,
    description: &'static str,
    input_schema: fn() -> Value,
    output_schema: fn() -> Value,
    run: fn(Value, &mut CallContext<'_>) -> Reply,
}

struct CallContext<'a> {
    connection: &'a Mutex<Connection>,
    token: Option<Value>,
    progress: u64,
    kept_session: Option<KeptSession>,
}

#[derive(Default)]
struct Connection {
    active_calls: usize,
    abandon_sessions: bool,
    stdout_closed: bool,
    kept_sessions: HashSet<KeptSession>,
}

pub fn serve() {
    let connection = Mutex::new(Connection::default());
    thread::scope(|scope| {
        let mut stdin = io::stdin().lock();
        let mut line = Vec::new();
        loop {
            line.clear();
            match stdin.read_until(b'\n', &mut line) {
                Ok(0) => break,
                Ok(_) => dispatch(&line, &connection, scope),
                Err(error) => {
                    eprintln!("Cannot read MCP stdin. {error}");
                    break;
                }
            }
        }
        let mut state = connection.lock().unwrap_or_else(PoisonError::into_inner);
        state.abandon_sessions |= state.active_calls > 0;
    });
    let state = connection
        .into_inner()
        .unwrap_or_else(PoisonError::into_inner);
    if state.abandon_sessions {
        for session in state.kept_sessions {
            if let Err(error) = session.close() {
                eprintln!("Cannot close the disconnected MCP session. {error}");
            }
        }
    }
}

fn dispatch<'scope>(
    line: &[u8],
    connection: &'scope Mutex<Connection>,
    scope: &'scope Scope<'scope, '_>,
) {
    let message: Value = match serde_json::from_slice(line) {
        Ok(message) => message,
        Err(_) => {
            respond(
                connection,
                Value::Null,
                Err(RpcError::new(-32700, "Parse error")),
            );
            return;
        }
    };
    let id = message.get("id").cloned();
    let request = match serde_json::from_value::<Request>(message) {
        Ok(request) if request.jsonrpc == "2.0" && id.as_ref().is_none_or(is_identifier) => request,
        _ => {
            respond(
                connection,
                Value::Null,
                Err(RpcError::new(-32600, "Invalid Request")),
            );
            return;
        }
    };
    let Some(id) = id else {
        return;
    };
    let result = match request.method {
        Method::Initialize => initialize(&request.params),
        Method::Ping => Ok(json!({})),
        Method::ListTools => {
            Ok(json!({"tools": TOOLS.iter().map(Tool::schema).collect::<Vec<_>>()}))
        }
        Method::CallTool => {
            start_call(id, request.params, connection, scope);
            return;
        }
        Method::Initialized | Method::Cancelled => {
            Err(RpcError::new(-32600, "A notification must have no id"))
        }
        Method::Unknown => Err(RpcError::new(-32601, "Method not found")),
    };
    respond(connection, id, result);
}

fn initialize(params: &Value) -> Reply {
    let requested = params["protocolVersion"]
        .as_str()
        .ok_or_else(|| RpcError::invalid_params("initialize requires protocolVersion"))?;
    let version = match requested {
        "2025-03-26" | "2024-11-05" => requested,
        _ => PROTOCOL_VERSION,
    };
    Ok(json!({
        "protocolVersion": version,
        "capabilities": {"tools": {}},
        "serverInfo": {"name": "heph", "version": env!("CARGO_PKG_VERSION")}
    }))
}

fn start_call<'scope>(
    id: Value,
    params: Value,
    connection: &'scope Mutex<Connection>,
    scope: &'scope Scope<'scope, '_>,
) {
    let (tool, call) = match Call::parse(params) {
        Ok(call) => call,
        Err(error) => {
            respond(connection, id, Err(error));
            return;
        }
    };
    connection
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .active_calls += 1;
    let reply_id = id.clone();
    let thread = thread::Builder::new()
        .name("mcp-tool".into())
        .spawn_scoped(scope, move || {
            let mut context = CallContext {
                connection,
                token: call.meta.progress_token,
                progress: 0,
                kept_session: None,
            };
            let result = (tool.run)(call.arguments, &mut context);
            let mut state = connection.lock().unwrap_or_else(PoisonError::into_inner);
            state.kept_sessions.extend(context.kept_session);
            state.send(RpcError::response(reply_id, result));
            state.active_calls -= 1;
        });
    if let Err(error) = thread {
        let mut state = connection.lock().unwrap_or_else(PoisonError::into_inner);
        state.active_calls -= 1;
        state.send(RpcError::response(id, Err(RpcError::internal(error))));
    }
}

fn respond(connection: &Mutex<Connection>, id: Value, result: Reply) {
    connection
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .send(RpcError::response(id, result));
}

fn is_identifier(value: &Value) -> bool {
    value.is_string() || value.is_i64() || value.is_u64()
}

impl Tool {
    fn schema(&self) -> Value {
        json!({
            "name": self.name,
            "description": self.description,
            "inputSchema": (self.input_schema)(),
            "outputSchema": (self.output_schema)()
        })
    }
}

impl Call {
    fn parse(params: Value) -> Result<(&'static Tool, Self), RpcError> {
        let call: Self = serde_json::from_value(params).map_err(RpcError::invalid_params)?;
        if call
            .meta
            .progress_token
            .as_ref()
            .is_some_and(|token| !is_identifier(token))
        {
            return Err(RpcError::invalid_params(
                "progressToken must be a string or integer",
            ));
        }
        let tool = TOOLS
            .iter()
            .find(|tool| tool.name == call.name)
            .ok_or_else(|| RpcError::invalid_params(format!("Unknown tool {:?}", call.name)))?;
        Ok((tool, call))
    }
}

impl CallContext<'_> {
    fn progress(&mut self, message: impl FnOnce() -> String) {
        if let Some(token) = &self.token {
            self.progress += 1;
            self.connection.lock().unwrap_or_else(PoisonError::into_inner).send(json!({
                "jsonrpc": "2.0",
                "method": "notifications/progress",
                "params": {"progressToken": token, "progress": self.progress, "message": message()}
            }));
        }
    }
}

impl Connection {
    fn send(&mut self, message: Value) {
        if self.stdout_closed {
            return;
        }
        let mut stdout = io::stdout().lock();
        if let Err(error) = writeln!(stdout, "{message}").and_then(|()| stdout.flush()) {
            if error.kind() != io::ErrorKind::BrokenPipe {
                eprintln!("Cannot write MCP stdout. {error}");
            }
            self.stdout_closed = true;
            self.abandon_sessions = true;
        }
    }
}

impl RpcError {
    fn new(code: i32, message: impl ToString) -> Self {
        Self {
            code,
            message: message.to_string(),
        }
    }

    fn invalid_params(message: impl ToString) -> Self {
        Self::new(-32602, message)
    }

    fn internal(message: impl ToString) -> Self {
        Self::new(-32603, message)
    }

    fn response(id: Value, reply: Reply) -> Value {
        match reply {
            Ok(result) => json!({"jsonrpc": "2.0", "id": id, "result": result}),
            Err(error) => json!({
                "jsonrpc": "2.0",
                "id": id,
                "error": {"code": error.code, "message": error.message}
            }),
        }
    }
}
