use std::{
    error::Error,
    fmt::{self, Display, Formatter},
};

use super::Value;

/// A Luau number is a 64-bit float. It holds every integer up to this size exactly.
const EXACT_INTEGER_LIMIT: u64 = 1 << 53;

#[derive(Debug, PartialEq, Eq)]
pub struct ValueError(Vec<String>);

impl Display for ValueError {
    fn fmt(&self, formatter: &mut Formatter<'_>) -> fmt::Result {
        formatter.write_str(&self.0.join("\n"))
    }
}

impl Error for ValueError {}

impl TryFrom<toml::Value> for Value {
    type Error = ValueError;

    fn try_from(raw: toml::Value) -> Result<Self, Self::Error> {
        let mut problems = Vec::new();
        from_toml(&raw, "Value", &mut problems).ok_or(ValueError(problems))
    }
}

impl TryFrom<serde_json::Value> for Value {
    type Error = ValueError;

    fn try_from(raw: serde_json::Value) -> Result<Self, Self::Error> {
        from_json(raw, "Value").map_err(|problem| ValueError(vec![problem]))
    }
}

pub(super) fn from_toml(raw: &toml::Value, at: &str, problems: &mut Vec<String>) -> Option<Value> {
    use toml::Value as Toml;

    let problem_count = problems.len();
    let value = match raw {
        Toml::Boolean(value) => Value::Bool(*value),
        Toml::Integer(value) if value.unsigned_abs() <= EXACT_INTEGER_LIMIT => {
            Value::Number(*value as f64)
        }
        Toml::Float(value) if value.is_finite() => Value::Number(*value),
        Toml::String(value) => Value::String(value.clone()),
        Toml::Array(items) if !items.is_empty() => Value::Array(
            items
                .iter()
                .enumerate()
                .filter_map(|(index, item)| {
                    from_toml(item, &format!("{at}[{}]", index + 1), problems)
                })
                .collect(),
        ),
        Toml::Table(items) if !items.is_empty() => Value::Table(
            items
                .iter()
                .filter_map(|(key, item)| {
                    let value = from_toml(item, &format!("{at}[{key:?}]"), problems)?;
                    Some((key.clone(), value))
                })
                .collect(),
        ),
        _ => {
            let reason = match raw {
                Toml::Integer(_) => "must be an integer between -2^53 and 2^53",
                Toml::Float(_) => "must be a finite number",
                Toml::Datetime(_) => "cannot be a date or time",
                _ => "cannot be an empty array or table",
            };
            problems.push(format!("{at} {reason}."));
            return None;
        }
    };
    (problems.len() == problem_count).then_some(value)
}

fn from_json(raw: serde_json::Value, at: &str) -> Result<Value, String> {
    use serde_json::Value as Json;

    match raw {
        Json::Null => Err(format!("{at} cannot be null.")),
        Json::Bool(value) => Ok(Value::Bool(value)),
        Json::Number(value) => value
            .as_f64()
            .filter(|value| value.is_finite())
            .map(Value::Number)
            .ok_or_else(|| format!("{at} must be a finite number.")),
        Json::String(value) => Ok(Value::String(value)),
        Json::Array(items) => items
            .into_iter()
            .enumerate()
            .map(|(index, item)| from_json(item, &format!("{at}[{}]", index + 1)))
            .collect::<Result<_, _>>()
            .map(Value::Array),
        Json::Object(items) => items
            .into_iter()
            .map(|(key, item)| {
                let value = from_json(item, &format!("{at}[{key:?}]"))?;
                Ok((key, value))
            })
            .collect::<Result<_, _>>()
            .map(Value::Table),
    }
}
