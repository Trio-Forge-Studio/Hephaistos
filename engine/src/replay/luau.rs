use std::{collections::BTreeMap, fmt::Write};

use serde_json::Value as Json;

use crate::scenario::{InstancePath, Value};

pub(super) fn quote(text: &str) -> String {
    let mut quoted = String::from("\"");
    for ch in text.chars() {
        match ch {
            '"' => quoted.push_str("\\\""),
            '\\' => quoted.push_str("\\\\"),
            '\n' => quoted.push_str("\\n"),
            '\r' => quoted.push_str("\\r"),
            '\t' => quoted.push_str("\\t"),
            ch if ch.is_ascii_control() => {
                let _ = write!(quoted, "\\{:03}", ch as u32);
            }
            ch => quoted.push(ch),
        }
    }
    quoted.push('"');
    quoted
}

pub(super) fn strings<'a>(items: impl IntoIterator<Item = &'a str>) -> String {
    format!(
        "{{{}}}",
        items.into_iter().map(quote).collect::<Vec<_>>().join(", ")
    )
}

pub(super) fn path(path: &InstancePath) -> String {
    strings(std::iter::once(path.first()).chain(path.rest().iter().map(String::as_str)))
}

pub(super) fn with_args(template: &str, args: &[String]) -> String {
    format!("{template}\nreturn __hephRun({})", args.join(", "))
}

pub(super) fn saved(values: &BTreeMap<String, Value>) -> String {
    format!("local saved = {}\n", table(values))
}

fn table(values: &BTreeMap<String, Value>) -> String {
    let entries: Vec<_> = values
        .iter()
        .map(|(key, value)| format!("[{}] = {}", quote(key), literal(value)))
        .collect();
    format!("{{{}}}", entries.join(", "))
}

fn literal(value: &Value) -> String {
    match value {
        Value::Bool(value) => value.to_string(),
        Value::Number(value) => format!("{value:e}"),
        Value::String(value) => quote(value),
        Value::Array(values) => format!(
            "{{{}}}",
            values.iter().map(literal).collect::<Vec<_>>().join(", ")
        ),
        Value::Table(values) => table(values),
    }
}

pub(super) fn json(value: &Value) -> Json {
    match value {
        Value::Bool(value) => Json::Bool(*value),
        Value::Number(value) => serde_json::json!(*value),
        Value::String(value) => Json::String(value.clone()),
        Value::Array(values) => Json::Array(values.iter().map(json).collect()),
        Value::Table(values) => Json::Object(
            values
                .iter()
                .map(|(key, value)| (key.clone(), json(value)))
                .collect(),
        ),
    }
}
