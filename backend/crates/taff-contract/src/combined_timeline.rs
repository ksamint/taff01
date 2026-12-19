use crate::BaselineItemKind;
use chrono::NaiveDate;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

/// Plan 0005 T2 (spec planning-time.md PT-2): what a combined timeline covers.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum TimelineScopeKind {
    Projects,
    Team,
    Collection,
}

/// The selection a combined timeline was read for.
#[derive(Debug, Deserialize, JsonSchema, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TimelineScope {
    pub kind: TimelineScopeKind,
    /// The team or collection; none for a list of projects.
    pub id: Option<Uuid>,
    pub name: Option<String>,
}

/// One bar of a project's Gantt, as the project's own timeline computes it.
#[derive(Debug, Deserialize, JsonSchema, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CombinedTimelineItem {
    pub kind: BaselineItemKind,
    pub id: Uuid,
    pub title: String,
    pub parent_id: Option<Uuid>,
    #[schemars(range(min = 0))]
    pub depth: i32,
    pub start: NaiveDate,
    pub end: NaiveDate,
    /// False for a task drawn from its due date or its children only.
    pub planned: bool,
    #[schemars(range(min = 0, max = 100))]
    pub progress: i32,
    pub status: Option<String>,
    pub critical: bool,
    #[schemars(range(min = 0))]
    pub behind_days: i32,
}

/// One end of a dependency inside a project.
#[derive(Debug, Deserialize, JsonSchema, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CombinedTimelineEnd {
    pub kind: BaselineItemKind,
    pub id: Uuid,
}

#[derive(Debug, Deserialize, JsonSchema, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CombinedTimelineDependency {
    pub id: Uuid,
    pub from: CombinedTimelineEnd,
    pub to: CombinedTimelineEnd,
    pub conflict: bool,
}

#[derive(Debug, Deserialize, JsonSchema, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CombinedTimelinePhase {
    pub id: Uuid,
    pub name: String,
    pub start: NaiveDate,
    pub end: NaiveDate,
}

/// One readable project with its live plan.
#[derive(Debug, Deserialize, JsonSchema, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CombinedTimelineProject {
    pub id: Uuid,
    pub name: String,
    /// `low`, `medium` or `high`, as on the project's own timeline.
    pub risk: String,
    pub start: Option<NaiveDate>,
    pub planned_end: Option<NaiveDate>,
    pub forecast_end: Option<NaiveDate>,
    pub slip_days: i32,
    pub items: Vec<CombinedTimelineItem>,
    pub dependencies: Vec<CombinedTimelineDependency>,
    pub phases: Vec<CombinedTimelinePhase>,
}

/// A read-only Gantt over several projects (`GET /api/timelines`).
#[derive(Debug, Deserialize, JsonSchema, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CombinedTimeline {
    pub workspace_id: Uuid,
    pub today: NaiveDate,
    pub time_zone: String,
    pub scope: TimelineScope,
    /// The first and last day any bar or phase covers.
    pub start: Option<NaiveDate>,
    pub end: Option<NaiveDate>,
    #[schemars(length(max = 50))]
    pub projects: Vec<CombinedTimelineProject>,
    /// The team or collection holds more readable projects than one view shows.
    pub truncated: bool,
}
