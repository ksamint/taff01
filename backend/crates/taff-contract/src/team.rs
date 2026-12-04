use chrono::{DateTime, Utc};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

/// Plan 0005 W1 (spec work-structure.md WS-3): a team inside one organization.
/// A team groups members and projects; it hides nothing and grants nothing.
#[derive(Debug, Deserialize, JsonSchema, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Team {
    pub id: Uuid,
    pub workspace_id: Uuid,
    #[schemars(length(min = 1, max = 80))]
    pub name: String,
    /// A human member of the team, or none.
    pub lead_member_id: Option<Uuid>,
    #[schemars(range(min = 1))]
    pub version: i32,
    pub archived_at: Option<DateTime<Utc>>,
    #[schemars(length(max = 500))]
    pub member_ids: Vec<Uuid>,
    /// Projects of the team that are not archived; a project belongs to one team.
    #[schemars(length(max = 500))]
    pub project_ids: Vec<Uuid>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TeamInput {
    pub workspace_id: Uuid,
    #[schemars(length(min = 1, max = 80))]
    pub name: String,
    /// Made a member of the team as it is created.
    #[serde(default)]
    pub lead_member_id: Option<Uuid>,
}

/// A whole replacement of the editable fields, checked against `version`.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TeamEdit {
    #[schemars(range(min = 1))]
    pub version: i32,
    #[schemars(length(min = 1, max = 80))]
    pub name: String,
    pub lead_member_id: Option<Uuid>,
    pub archived: bool,
}
