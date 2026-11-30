use crate::ProjectActual;
use chrono::{DateTime, NaiveDate, Utc};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use uuid::Uuid;

/// Plan 0006 G5: what a dashboard shows for each of its projects.
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Deserialize, JsonSchema, Serialize,
)]
#[serde(rename_all = "snake_case")]
pub enum DashboardWidget {
    Status,
    Risk,
    Budget,
    Milestones,
}

#[derive(Debug, Deserialize, JsonSchema, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Dashboard {
    pub id: Uuid,
    pub workspace_id: Uuid,
    pub owner_id: Uuid,
    #[schemars(length(min = 1, max = 80))]
    pub name: String,
    pub shared: bool,
    #[schemars(length(min = 1, max = 4))]
    pub widgets: Vec<DashboardWidget>,
    /// Empty: every project the viewer can read.
    #[schemars(length(max = 50))]
    pub project_ids: Vec<Uuid>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DashboardInput {
    pub workspace_id: Uuid,
    #[schemars(length(min = 1, max = 80))]
    pub name: String,
    pub shared: bool,
    #[schemars(length(min = 1, max = 4))]
    pub widgets: Vec<DashboardWidget>,
    #[schemars(length(max = 50))]
    pub project_ids: Vec<Uuid>,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DashboardEdit {
    #[schemars(length(min = 1, max = 80))]
    pub name: String,
    pub shared: bool,
    #[schemars(length(min = 1, max = 4))]
    pub widgets: Vec<DashboardWidget>,
    #[schemars(length(max = 50))]
    pub project_ids: Vec<Uuid>,
}

#[derive(Debug, Deserialize, JsonSchema, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DashboardRisk {
    /// The plan model's level: low, medium or high.
    pub level: String,
    pub forecast_end: Option<NaiveDate>,
}

#[derive(Debug, Deserialize, JsonSchema, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DashboardMilestone {
    pub name: String,
    pub date: NaiveDate,
}

#[derive(Debug, Deserialize, JsonSchema, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DashboardProject {
    pub project_id: Uuid,
    pub name: String,
    /// Task counts by status; present when the dashboard shows status.
    pub tasks: Option<BTreeMap<String, i64>>,
    pub risk: Option<DashboardRisk>,
    /// Present only when the viewer may read the project's finance.
    pub finance: Option<ProjectActual>,
    pub next_milestone: Option<DashboardMilestone>,
}

#[derive(Debug, Deserialize, JsonSchema, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DashboardData {
    pub dashboard_id: Uuid,
    pub projects: Vec<DashboardProject>,
    /// Chosen projects the viewer cannot read; they are counted, never shown.
    pub hidden: i64,
}
