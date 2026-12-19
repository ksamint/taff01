use chrono::{DateTime, Utc};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

/// Plan 0005 T5 (spec planning-time.md PT-5): what a hill dot stands for.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum HillTargetKind {
    Phase,
    Task,
}

/// One recorded position: 0 is the foot of the hill, 50 the top (figured
/// out), 100 done.
#[derive(Debug, Deserialize, JsonSchema, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HillPoint {
    pub id: Uuid,
    #[schemars(range(min = 0, max = 100))]
    pub position: i32,
    /// The member who moved it; null once that member is gone.
    pub moved_by: Option<Uuid>,
    pub created_at: DateTime<Utc>,
}

/// A phase or a parent task on the project's hill, with its latest points.
#[derive(Debug, Deserialize, JsonSchema, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HillTarget {
    pub kind: HillTargetKind,
    pub id: Uuid,
    #[schemars(length(min = 1, max = 500))]
    pub name: String,
    /// The latest position; null before the first move.
    pub position: Option<i32>,
    /// The two latest positions are the same.
    pub stale: bool,
    #[schemars(range(min = 0))]
    pub point_count: i32,
    pub can_move: bool,
    /// Newest first, at most 20.
    #[schemars(length(max = 20))]
    pub history: Vec<HillPoint>,
}

/// The project's hill: its phases in order, then its parent tasks by number.
#[derive(Debug, Deserialize, JsonSchema, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProjectHill {
    pub project_id: Uuid,
    pub targets: Vec<HillTarget>,
}

/// Exactly one of `phaseId` and `taskId`.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HillMove {
    #[serde(default)]
    pub phase_id: Option<Uuid>,
    #[serde(default)]
    pub task_id: Option<Uuid>,
    #[schemars(range(min = 0, max = 100))]
    pub position: i32,
}
