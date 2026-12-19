use chrono::NaiveDate;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

/// Plan 0005 T4 (spec planning-time.md PT-4): how much a task matters inside
/// an appetite.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ScopeImportance {
    Must,
    Nice,
}

impl ScopeImportance {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Must => "must",
            Self::Nice => "nice",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "must" => Some(Self::Must),
            "nice" => Some(Self::Nice),
            _ => None,
        }
    }
}

/// A task inside an appetite, with its forecast finish on the live plan.
#[derive(Debug, Deserialize, JsonSchema, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ScopedTask {
    pub task_id: Uuid,
    pub number: i32,
    #[schemars(length(min = 1, max = 500))]
    pub title: String,
    pub status: String,
    pub importance: ScopeImportance,
    pub version: i32,
    /// The task's forecast finish on the live Gantt; null when it has no bar.
    pub forecast_end: Option<NaiveDate>,
    /// Nice-to-have, not done, while the forecast runs past the appetite.
    pub review: bool,
}

/// A time budget in days for a project or one of its phases, read against
/// the live forecast.
#[derive(Debug, Deserialize, JsonSchema, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Appetite {
    pub id: Uuid,
    pub workspace_id: Uuid,
    pub project_id: Uuid,
    /// Null for the project's own appetite.
    pub phase_id: Option<Uuid>,
    pub phase_name: Option<String>,
    #[schemars(range(min = 1, max = 1000))]
    pub days: i32,
    pub version: i32,
    /// The phase's start, or the plan's first day for the project.
    pub start: Option<NaiveDate>,
    /// The latest forecast finish of its scope (of the whole plan when a
    /// project appetite has no scope yet).
    pub forecast_end: Option<NaiveDate>,
    /// The latest forecast finish of its must-have tasks.
    pub must_forecast_end: Option<NaiveDate>,
    /// Days from `start` to `forecast_end`, both counted.
    pub forecast_days: Option<i32>,
    /// Days the forecast runs past the appetite; 0 when it fits.
    #[schemars(range(min = 0))]
    pub over_days: i32,
    #[schemars(length(max = 2000))]
    pub tasks: Vec<ScopedTask>,
}

/// A project's appetites (the project's first, then by phase) and whether
/// the reader may set them.
#[derive(Debug, Deserialize, JsonSchema, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProjectAppetites {
    pub appetites: Vec<Appetite>,
    pub can_manage: bool,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AppetiteInput {
    pub project_id: Uuid,
    /// Omit for the project's own appetite.
    #[serde(default)]
    pub phase_id: Option<Uuid>,
    #[schemars(range(min = 1, max = 1000))]
    pub days: i32,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AppetiteEdit {
    pub version: i32,
    #[schemars(range(min = 1, max = 1000))]
    pub days: i32,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ScopeInput {
    pub importance: ScopeImportance,
}
