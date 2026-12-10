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
            tools.click(x, y, remaining())?;
        }
        Action::Press { key, hold } => {
            tools.press(key, *hold, remaining())?;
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
            tools.evaluate(*side, &code, remaining())?;
        }
        Action::Screenshot { name } => {
            let bytes = tools.screenshot(remaining())?;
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
        let reply = tools.evaluate(side, &code(remaining), remaining)?;
        let result: ActionReply = serde_json::from_str(&reply)
            .map_err(|error| ToolError::Tool(format!("Invalid action result. {error}")))?;
        if result.ready {
            return Ok(result);
        }
        let remaining = timeout.saturating_sub(start.elapsed());
        thread::sleep(remaining.min(POLL_INTERVAL));
        if start.elapsed() >= timeout {
            return Err(ToolError::Runtime(
                result
                    .note
                    .unwrap_or_else(|| "The action timed out.".into()),
            ));
        }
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
