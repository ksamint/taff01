use chrono::{DateTime, Utc};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

/// Plan 0005 W3 (spec work-structure.md WS-5): a goal measures one number
/// from a starting value toward a target. Its current value is the latest
/// update, or the starting value before any.
#[derive(Debug, Deserialize, JsonSchema, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Goal {
    pub id: Uuid,
    pub workspace_id: Uuid,
    /// The person who updates it; none after the owner left.
    pub owner_member_id: Option<Uuid>,
    #[schemars(length(min = 1, max = 120))]
    pub name: String,
    #[schemars(length(max = 24))]
    pub unit: String,
    pub start_value: f64,
    pub target_value: f64,
    pub current_value: f64,
    /// When the current value was measured; none before the first update.
    pub measured_at: Option<DateTime<Utc>>,
    #[schemars(range(min = 1))]
    pub version: i32,
    pub archived_at: Option<DateTime<Utc>>,
    /// Collections and projects it advances that are not archived.
    #[schemars(length(max = 50))]
    pub links: Vec<GoalLink>,
    pub updated_at: DateTime<Utc>,
}

/// One collection or one project a goal advances.
#[derive(Debug, Deserialize, JsonSchema, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GoalLink {
    pub id: Uuid,
    pub collection_id: Option<Uuid>,
    pub project_id: Option<Uuid>,
    pub name: String,
}

/// One measurement of a goal.
#[derive(Debug, Deserialize, JsonSchema, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GoalUpdate {
    pub id: Uuid,
    pub goal_id: Uuid,
    /// The person who measured it; none after they left.
    pub member_id: Option<Uuid>,
    pub value: f64,
    #[schemars(length(max = 280))]
    pub note: String,
    pub created_at: DateTime<Utc>,
}

/// A new goal, owned by the person who creates it.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GoalInput {
    pub workspace_id: Uuid,
    #[schemars(length(min = 1, max = 120))]
    pub name: String,
    #[serde(default)]
    #[schemars(length(max = 24))]
    pub unit: String,
    pub start_value: f64,
    pub target_value: f64,
}

/// A whole replacement of the editable fields, checked against `version`.
/// Only an admin changes the owner.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GoalEdit {
    #[schemars(range(min = 1))]
    pub version: i32,
    #[schemars(length(min = 1, max = 120))]
    pub name: String,
    #[schemars(length(max = 24))]
    pub unit: String,
    pub start_value: f64,
    pub target_value: f64,
    pub owner_member_id: Option<Uuid>,
    pub archived: bool,
}

/// Exactly one of the two.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GoalLinkInput {
    #[serde(default)]
    pub collection_id: Option<Uuid>,
    #[serde(default)]
    pub project_id: Option<Uuid>,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GoalUpdateInput {
    pub value: f64,
    #[serde(default)]
    #[schemars(length(max = 280))]
    pub note: String,
}
