use std::{
    collections::{BTreeMap, HashSet},
    fs,
    io::Cursor,
    path::Path,
    thread,
    time::{Duration, Instant},
};

use serde::Deserialize;

use crate::{
    scenario::{Action, Side, Value},
    studio::{StepTools, ToolError},
};

use super::{Screenshot, luau, steps::POLL_INTERVAL};

// The engine checks the deadline of an action on its own clock. The call to Studio gets
// more time than the action has left, so that an action at its deadline reports what
// it saw and not a timeout of the transport.
const CALL_GRACE: Duration = Duration::from_secs(5);
const INSTANCES: &str = include_str!("luau/instances.luau");
const GUI: &str = include_str!("luau/gui.luau");

pub(super) fn run(
    tools: &mut impl StepTools,
    action: &Action,
    timeout: Duration,
    prelude: impl FnOnce(Side) -> String,
    saved: &BTreeMap<String, Value>,
    output_dir: &Path,
    screenshots: &mut Vec<Screenshot>,
) -> Result<(), ToolError> {
    let start = Instant::now();
    let remaining = || timeout.saturating_sub(start.elapsed());
    let call = || remaining() + CALL_GRACE;
    match action {
        Action::Goto {
            to,
            offset: [x, y, z],
        } => {
            let script = format!("{INSTANCES}\n{}", include_str!("luau/goto.luau"));
            let code = luau::with_args(
                &script,
                &[luau::path(to), x.to_string(), y.to_string(), z.to_string()],
            );
            wait(tools, Side::Server, timeout, |_| code.clone())?;
        }
        Action::Click { element } => {
            let script = format!("{INSTANCES}\n{GUI}\n{}", include_str!("luau/click.luau"));
            let code = luau::with_args(&script, &[luau::path(element)]);
            let ready = wait(tools, Side::Client, remaining(), |_| code.clone())?;
            let (x, y) = ready.x.zip(ready.y).ok_or_else(|| {
                ToolError::Tool("The click tool returned no viewport point.".into())
            })?;
            tools.click(x, y, call())?;
        }
        Action::Press { key, hold } => {
            tools.press(key, *hold, call())?;
        }
        Action::Prompt { prompt } => {
            let script = format!("{INSTANCES}\n{}", include_str!("luau/prompt.luau"));
            let path = luau::path(prompt);
            wait(tools, Side::Client, remaining(), |time| {
                luau::with_args(&script, &[path.clone(), time.as_secs_f64().to_string()])
            })?;
        }
        Action::Arrange { side, luau: block } => {
            let code = format!(
                "{}\nreturn __hephArrange(function()\n{}\n{}\n{block}\nend)",
                include_str!("luau/arrange.luau"),
                luau::saved(saved),
                prelude(*side),
            );
            tools.evaluate(*side, &code, call())?;
        }
        Action::Screenshot { name } => {
            let bytes = tools.screenshot(call())?;
            let file = output_dir.join(format!("{name}.png"));
            let frame = screenshot(&bytes, &file)?;
            let colours = frame.colours;
            screenshots.retain(|earlier| earlier.file != frame.file);
            screenshots.push(frame);
            if colours < 16 {
                return Err(ToolError::Runtime(format!(
                    "Screenshot {name} has only {colours} colours."
                )));
            }
        }
    }
    if start.elapsed() > timeout {
        return Err(ToolError::Runtime(format!(
            "The action exceeded its {:.3} second timeout.",
            timeout.as_secs_f64()
        )));
    }
    Ok(())
}

#[derive(Deserialize)]
struct ActionReply {
    #[serde(default)]
    ready: bool,
    note: Option<String>,
    x: Option<i32>,
    y: Option<i32>,
}

fn wait(
    tools: &mut impl StepTools,
    side: Side,
    timeout: Duration,
    code: impl Fn(Duration) -> String,
) -> Result<ActionReply, ToolError> {
    let start = Instant::now();
    loop {
        let remaining = timeout.saturating_sub(start.elapsed());
        let reply = tools.evaluate(side, &code(remaining), remaining + CALL_GRACE)?;
        let result: ActionReply = serde_json::from_str(&reply)
            .map_err(|error| ToolError::Tool(format!("Invalid action result. {error}")))?;
        if result.ready {
            return Ok(result);
        }
        if start.elapsed() + POLL_INTERVAL >= timeout {
            return Err(ToolError::Runtime(
                result
                    .note
                    .unwrap_or_else(|| "The action timed out.".into()),
            ));
        }
        thread::sleep(POLL_INTERVAL);
    }
}

fn screenshot(bytes: &[u8], file: &Path) -> Result<Screenshot, ToolError> {
    let mut decoder = png::Decoder::new(Cursor::new(bytes));
    decoder.set_transformations(png::Transformations::EXPAND);
    let frame = (|| {
        let mut reader = decoder.read_info()?;
        let mut pixels = vec![0; reader.output_buffer_size().ok_or("PNG is too large")?];
        let info = reader.next_frame(&mut pixels)?;
        let pixel_bytes = info.color_type.samples() * (info.bit_depth as usize).div_ceil(8);
        let colours = pixels[..info.buffer_size()]
            .chunks_exact(pixel_bytes)
            .collect::<HashSet<_>>()
            .len();
        Ok::<_, Box<dyn std::error::Error>>((colours, info.width, info.height))
    })()
    .map_err(|error| ToolError::Tool(format!("Cannot decode screenshot. {error}")))?;
    fs::write(file, bytes)?;
    Ok(Screenshot {
        file: file.into(),
        bytes: bytes.len(),
        width: frame.1,
        height: frame.2,
        colours: frame.0,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scenario::Scenario;

    struct NeverReady {
        shortest_call: Duration,
    }

    impl StepTools for NeverReady {
        fn evaluate(&mut self, _: Side, _: &str, timeout: Duration) -> Result<String, ToolError> {
            self.shortest_call = self.shortest_call.min(timeout);
            Ok(r#"{"note":"The GUI element is missing: PlayerGui.Absent"}"#.into())
        }

        fn click(&mut self, _: i32, _: i32, _: Duration) -> Result<(), ToolError> {
            panic!("unexpected click")
        }

        fn press(&mut self, _: &str, _: Duration, _: Duration) -> Result<(), ToolError> {
            panic!("unexpected key press")
        }

        fn screenshot(&mut self, _: Duration) -> Result<Vec<u8>, ToolError> {
            panic!("unexpected screenshot")
        }
    }

    #[test]
    fn an_action_at_its_deadline_reports_what_it_saw() {
        let scenario = Scenario::parse(
            "test",
            "format = 1\nsummary = \"Test\"\n[[step]]\nid = \"click\"\nclick = \"PlayerGui.Absent\"\n",
        )
        .unwrap();
        let action = scenario.steps[0].action.as_ref().unwrap();
        let mut tools = NeverReady {
            shortest_call: Duration::MAX,
        };
        let result = run(
            &mut tools,
            action,
            Duration::from_millis(250),
            |_| String::new(),
            &BTreeMap::new(),
            Path::new("."),
            &mut Vec::new(),
        );
        match result {
            Err(ToolError::Runtime(note)) => assert!(note.contains("PlayerGui.Absent"), "{note}"),
            other => panic!("expected the note of the action, got {other:?}"),
        }
        assert!(tools.shortest_call >= CALL_GRACE);
    }
}
