use chrono::{DateTime, Utc};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

/// Plan 0006 G1: one note an agent's later runs may read once a person approved it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, JsonSchema, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum AgentMemoryStatus {
    Proposed,
    Approved,
}

#[derive(Debug, Deserialize, JsonSchema, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AgentMemory {
    pub id: Uuid,
    pub workspace_id: Uuid,
    pub agent_id: Uuid,
    #[schemars(length(min = 1, max = 500))]
    pub body: String,
    pub status: AgentMemoryStatus,
    pub proposed_by: Uuid,
    pub approved_by: Option<Uuid>,
    pub approved_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AgentMemoryInput {
    pub agent_id: Uuid,
    #[schemars(length(min = 1, max = 500))]
    pub body: String,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct AgentMemoryEdit {
    #[schemars(length(min = 1, max = 500))]
    pub body: String,
}
