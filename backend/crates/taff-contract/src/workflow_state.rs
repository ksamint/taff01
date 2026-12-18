use chrono::{DateTime, Utc};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

/// Plan 0005 E2 (spec workflow.md WF-2): one of the four fixed task statuses.
/// A named state lives inside exactly one of them.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum StateCategory {
    Todo,
    InProgress,
    NeedsReview,
    Done,
}

impl StateCategory {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Todo => "todo",
            Self::InProgress => "in_progress",
            Self::NeedsReview => "needs_review",
            Self::Done => "done",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "todo" => Some(Self::Todo),
            "in_progress" => Some(Self::InProgress),
            "needs_review" => Some(Self::NeedsReview),
            "done" => Some(Self::Done),
            _ => None,
        }
    }
}

/// An ordered label inside one status, kept for one team (it applies to the
/// team's projects) or for one project. Exactly one of the two is set.
#[derive(Debug, Deserialize, JsonSchema, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorkflowState {
    pub id: Uuid,
    pub workspace_id: Uuid,
    pub team_id: Option<Uuid>,
    pub project_id: Option<Uuid>,
    pub category: StateCategory,
    #[schemars(length(min = 1, max = 40))]
    pub name: String,
    /// Order inside its scope and status, from 0.
    #[schemars(range(min = 0))]
    pub position: i32,
    #[schemars(range(min = 1))]
    pub version: i32,
    pub archived_at: Option<DateTime<Utc>>,
    pub updated_at: DateTime<Utc>,
}

/// The states of one team or project: its own, archived ones last, and for a
/// project the active states of its team. `canManage` says whether the
/// reader may add, rename, reorder and archive its own states.
#[derive(Debug, Deserialize, JsonSchema, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ScopeStates {
    #[schemars(length(max = 200))]
    pub states: Vec<WorkflowState>,
    #[schemars(length(max = 200))]
    pub inherited: Vec<WorkflowState>,
    pub can_manage: bool,
}

/// Exactly one of `teamId` and `projectId`.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorkflowStateInput {
    #[serde(default)]
    pub team_id: Option<Uuid>,
    #[serde(default)]
    pub project_id: Option<Uuid>,
    pub category: StateCategory,
    #[schemars(length(min = 1, max = 40))]
    pub name: String,
}

/// A whole replacement of the editable parts, checked against `version`.
/// `position` moves the state among the others of its scope and status.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorkflowStateEdit {
    #[schemars(range(min = 1))]
    pub version: i32,
    #[schemars(length(min = 1, max = 40))]
    pub name: String,
    #[schemars(range(min = 0, max = 199))]
    pub position: i32,
    pub archived: bool,
}

/// The named state of one task. `states` are the active states that apply to
/// the task's project in its current status; `stateId` is the task's state
/// only while it is one of them.
#[derive(Debug, Deserialize, JsonSchema, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TaskState {
    pub task_id: Uuid,
    pub category: StateCategory,
    pub state_id: Option<Uuid>,
    #[schemars(length(max = 200))]
    pub states: Vec<WorkflowState>,
    pub can_set: bool,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TaskStateInput {
    pub state_id: Uuid,
}
