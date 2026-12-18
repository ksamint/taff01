use chrono::{DateTime, NaiveDate, Utc};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

/// Plan 0005 T1 (spec planning-time.md PT-1): what a Gantt bar is.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum BaselineItemKind {
    Task,
    Milestone,
}

impl BaselineItemKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Task => "task",
            Self::Milestone => "milestone",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "task" => Some(Self::Task),
            "milestone" => Some(Self::Milestone),
            _ => None,
        }
    }
}

/// A saved, immutable copy of a project's Gantt dates.
#[derive(Debug, Deserialize, JsonSchema, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PlanBaseline {
    pub id: Uuid,
    pub workspace_id: Uuid,
    pub project_id: Uuid,
    #[schemars(length(min = 1, max = 80))]
    pub name: String,
    /// The organization's time zone the dates were read in.
    #[schemars(length(min = 1, max = 100))]
    pub time_zone: String,
    /// The member who saved it; null once that member is gone.
    pub created_by: Option<Uuid>,
    pub created_at: DateTime<Utc>,
    #[schemars(range(min = 0))]
    pub item_count: i32,
}

/// A project's baselines, newest first, and whether the reader may save one.
#[derive(Debug, Deserialize, JsonSchema, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProjectBaselines {
    #[schemars(length(max = 100))]
    pub baselines: Vec<PlanBaseline>,
    pub can_save: bool,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PlanBaselineInput {
    pub project_id: Uuid,
    #[schemars(length(min = 1, max = 80))]
    pub name: String,
}

/// How one bar compares with the baseline.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum BaselineChange {
    /// Same start and finish.
    Unchanged,
    /// Start or finish moved; the variances say by how many days.
    Moved,
    /// Had no dates in the baseline and has them now.
    Scheduled,
    /// Has no dates now.
    Unscheduled,
    /// Not in the baseline.
    Added,
    /// In the baseline, no longer on the project's Gantt.
    Removed,
}

/// One bar: the baseline's dates, the live dates and the difference in days
/// (live minus baseline; positive is later).
#[derive(Debug, Deserialize, JsonSchema, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BaselineVariance {
    pub kind: BaselineItemKind,
    pub source_id: Uuid,
    #[schemars(length(min = 1, max = 500))]
    pub label: String,
    pub baseline_start: Option<NaiveDate>,
    pub baseline_finish: Option<NaiveDate>,
    pub live_start: Option<NaiveDate>,
    pub live_finish: Option<NaiveDate>,
    pub start_variance_days: Option<i32>,
    pub finish_variance_days: Option<i32>,
    pub change: BaselineChange,
}

/// Counts by change and how far the project's last finish moved.
#[derive(Debug, Deserialize, JsonSchema, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BaselineSummary {
    #[schemars(range(min = 0))]
    pub moved: i32,
    #[schemars(range(min = 0))]
    pub added: i32,
    #[schemars(range(min = 0))]
    pub removed: i32,
    #[schemars(range(min = 0))]
    pub unscheduled: i32,
    /// The latest live finish minus the latest baseline finish, in days.
    pub finish_variance_days: Option<i32>,
}

/// A baseline set against the project's live Gantt: the live bars in Gantt
/// order, then the removed ones in baseline order.
#[derive(Debug, Deserialize, JsonSchema, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BaselineComparison {
    pub baseline: PlanBaseline,
    pub summary: BaselineSummary,
    #[schemars(length(max = 10000))]
    pub items: Vec<BaselineVariance>,
}

/// What `projects.baselines.list` returns: the project's baselines and the
/// newest one set against the live plan.
#[derive(Debug, Deserialize, JsonSchema, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AgentBaselines {
    #[schemars(length(max = 100))]
    pub baselines: Vec<PlanBaseline>,
    pub latest: Option<BaselineComparison>,
}
