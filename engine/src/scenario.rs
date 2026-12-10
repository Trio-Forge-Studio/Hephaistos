mod parse;
#[cfg(test)]
mod tests;
mod value;

use std::{
    collections::BTreeMap,
    error::Error,
    fmt::{self, Display, Formatter},
    fs,
    path::Path,
    time::Duration,
};

pub use value::ValueError;

#[derive(Debug, PartialEq)]
pub struct Scenario {
    pub name: String,
    pub summary: String,
    pub prelude: Prelude,
    pub steps: Vec<Step>,
}

#[derive(Debug, Default, PartialEq)]
pub struct Prelude {
    pub server: String,
    pub client: String,
}

#[derive(Debug, PartialEq)]
pub struct Step {
    pub id: StepId,
    pub action: Option<Action>,
    pub wait_for: Vec<Expectation>,
    pub expect: Vec<Expectation>,
    pub save: Vec<Save>,
    pub timeout: Duration,
}

#[derive(Debug, PartialEq)]
pub enum Action {
    Goto { to: InstancePath, offset: [f64; 3] },
    Click { element: InstancePath },
    Press { key: String, hold: Duration },
    Prompt { prompt: InstancePath },
    Arrange { side: Side, luau: String },
    Screenshot { name: String },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Side {
    Server,
    Client,
}

#[derive(Debug, PartialEq)]
pub enum Expectation {
    Text {
        matcher: TextMatch,
        at: InstancePath,
    },
    Truthy {
        side: Side,
        expr: String,
    },
    Equals {
        side: Side,
        expr: String,
        value: Value,
    },
    SidesAgree {
        server: String,
        client: String,
    },
}

#[derive(Debug, PartialEq)]
pub enum TextMatch {
    Exact(String),
    Contains(String),
}

#[derive(Debug, PartialEq)]
pub struct Save {
    pub name: String,
    pub side: Side,
    pub expr: String,
}

#[derive(Debug, PartialEq, Eq)]
pub struct InstancePath {
    first: String,
    rest: Vec<String>,
}

impl InstancePath {
    pub fn first(&self) -> &str {
        &self.first
    }

    pub fn rest(&self) -> &[String] {
        &self.rest
    }
}

impl Display for InstancePath {
    fn fmt(&self, formatter: &mut Formatter<'_>) -> fmt::Result {
        formatter.write_str(&self.first)?;
        for name in &self.rest {
            write!(formatter, ".{name}")?;
        }
        Ok(())
    }
}

#[derive(Debug, PartialEq, Eq, Hash)]
pub struct StepId(String);

impl StepId {
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl Display for StepId {
    fn fmt(&self, formatter: &mut Formatter<'_>) -> fmt::Result {
        formatter.write_str(self.as_str())
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum Value {
    Bool(bool),
    Number(f64),
    String(String),
    Array(Vec<Value>),
    Table(BTreeMap<String, Value>),
}

#[derive(Debug, PartialEq, Eq)]
pub struct ScenarioError {
    problems: Vec<String>,
}

impl ScenarioError {
    fn single(problem: String) -> Self {
        Self {
            problems: vec![problem],
        }
    }

    pub fn problems(&self) -> &[String] {
        &self.problems
    }
}

impl Display for ScenarioError {
    fn fmt(&self, formatter: &mut Formatter<'_>) -> fmt::Result {
        formatter.write_str(&self.problems.join("\n"))
    }
}

impl Error for ScenarioError {}

impl Scenario {
    pub fn parse(name: &str, text: &str) -> Result<Self, ScenarioError> {
        parse::scenario(name, text)
    }

    pub fn load(path: &Path) -> Result<Self, ScenarioError> {
        if path.extension().and_then(|extension| extension.to_str()) != Some("toml") {
            return Err(ScenarioError::single(format!(
                "Scenario file '{}' must have the .toml extension.",
                path.display()
            )));
        }
        let name = path
            .file_stem()
            .and_then(|stem| stem.to_str())
            .ok_or_else(|| {
                ScenarioError::single(format!(
                    "Scenario file '{}' must have a UTF-8 name.",
                    path.display()
                ))
            })?;
        let text = fs::read_to_string(path).map_err(|error| {
            ScenarioError::single(format!(
                "Cannot read scenario file '{}'. {error}",
                path.display()
            ))
        })?;
        Self::parse(name, &text)
    }
}
