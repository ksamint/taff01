use chrono::{DateTime, NaiveDate, Utc};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

/// Plan 0005 T3 (spec planning-time.md PT-3): a time box of one team. A task
/// sits in at most one open cycle; a closed cycle keeps its tasks as history.
#[derive(Debug, Deserialize, JsonSchema, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Cycle {
    pub id: Uuid,
    pub workspace_id: Uuid,
    pub team_id: Uuid,
    #[schemars(length(min = 1, max = 80))]
    pub name: String,
    pub start_date: NaiveDate,
    pub end_date: NaiveDate,
    pub closed_at: Option<DateTime<Utc>>,
    /// The cycle the unfinished tasks were copied to when this one closed.
    pub carried_to_id: Option<Uuid>,
    #[schemars(range(min = 1))]
    pub version: i32,
    /// Tasks in the cycle that are not archived, and how many are done.
    #[schemars(range(min = 0))]
    pub task_count: i64,
    #[schemars(range(min = 0))]
    pub done_count: i64,
}

/// A team's cycles, newest first, and whether the reader plans them.
#[derive(Debug, Deserialize, JsonSchema, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TeamCycles {
    pub team_id: Uuid,
    pub cycles: Vec<Cycle>,
    pub can_manage: bool,
}

/// A task in a cycle.
#[derive(Debug, Deserialize, JsonSchema, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CycleTask {
    pub id: Uuid,
    pub number: i32,
    pub title: String,
    pub status: String,
    pub project_id: Option<Uuid>,
    pub project_name: Option<String>,
    pub owner_id: Uuid,
    /// The reader may add or remove this task (`task:edit`).
    pub can_edit: bool,
}

/// A task of the team's projects that the reader may add to an open cycle.
#[derive(Debug, Deserialize, JsonSchema, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CycleCandidate {
    pub id: Uuid,
    pub number: i32,
    pub title: String,
    pub project_name: Option<String>,
}

/// One cycle with its tasks; candidates only for a reader who plans an open cycle.
#[derive(Debug, Deserialize, JsonSchema, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CycleDetail {
    pub cycle: Cycle,
    pub tasks: Vec<CycleTask>,
    #[schemars(length(max = 200))]
    pub candidates: Vec<CycleCandidate>,
    pub can_manage: bool,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CycleInput {
    pub team_id: Uuid,
    #[schemars(length(min = 1, max = 80))]
    pub name: String,
    pub start_date: NaiveDate,
    pub end_date: NaiveDate,
}

/// A whole replacement of an open cycle's name and dates, checked against `version`.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CycleEdit {
    #[schemars(range(min = 1))]
    pub version: i32,
    #[schemars(length(min = 1, max = 80))]
    pub name: String,
    pub start_date: NaiveDate,
    pub end_date: NaiveDate,
}

/// Close a cycle and copy its unfinished tasks to `next_cycle_id`, which is
/// required when any are unfinished.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CycleClose {
    #[schemars(range(min = 1))]
    pub version: i32,
    #[serde(default)]
    pub next_cycle_id: Option<Uuid>,
}

/// A cycle and its tasks, for an agent (`cycles.list`).
#[derive(Debug, Deserialize, JsonSchema, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AgentCycle {
    pub cycle: Cycle,
    pub tasks: Vec<CycleTask>,
}
