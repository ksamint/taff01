use chrono::{DateTime, Utc};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

/// Plan 0005 W2 (spec work-structure.md WS-4): an initiative and a portfolio
/// are one object with a kind (ADR 0035 decision 2).
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum CollectionKind {
    Initiative,
    Portfolio,
}

impl CollectionKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Initiative => "initiative",
            Self::Portfolio => "portfolio",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "initiative" => Some(Self::Initiative),
            "portfolio" => Some(Self::Portfolio),
            _ => None,
        }
    }
}

/// Figures over the projects of a collection and of its active descendants,
/// each project counted once. Only projects that are not archived count.
#[derive(Debug, Default, Deserialize, JsonSchema, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CollectionRollup {
    #[schemars(range(min = 0))]
    pub projects: i64,
    /// Tasks that are not archived.
    #[schemars(range(min = 0))]
    pub tasks: i64,
    #[schemars(range(min = 0))]
    pub done: i64,
    /// Tasks not done whose due time has passed.
    #[schemars(range(min = 0))]
    pub overdue: i64,
    /// Projects by the health of their latest update; `unrated` has none.
    #[schemars(range(min = 0))]
    pub on_track: i64,
    #[schemars(range(min = 0))]
    pub at_risk: i64,
    #[schemars(range(min = 0))]
    pub off_track: i64,
    #[schemars(range(min = 0))]
    pub unrated: i64,
}

/// A collection of projects inside one organization. It hides nothing and
/// grants nothing.
#[derive(Debug, Deserialize, JsonSchema, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Collection {
    pub id: Uuid,
    pub workspace_id: Uuid,
    pub kind: CollectionKind,
    #[schemars(length(min = 1, max = 80))]
    pub name: String,
    /// The collection one level up, or none at the top. At most three levels.
    pub parent_id: Option<Uuid>,
    /// A person of the organization who is not a guest, or none.
    pub lead_member_id: Option<Uuid>,
    #[schemars(range(min = 1))]
    pub version: i32,
    pub archived_at: Option<DateTime<Utc>>,
    /// Projects linked to this collection itself that are not archived.
    #[schemars(length(max = 200))]
    pub project_ids: Vec<Uuid>,
    pub rollup: CollectionRollup,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CollectionInput {
    pub workspace_id: Uuid,
    pub kind: CollectionKind,
    #[schemars(length(min = 1, max = 80))]
    pub name: String,
    #[serde(default)]
    pub parent_id: Option<Uuid>,
    #[serde(default)]
    pub lead_member_id: Option<Uuid>,
}

/// A whole replacement of the editable fields, checked against `version`.
/// Only an admin changes the lead or archives; the lead edits the rest.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CollectionEdit {
    #[schemars(range(min = 1))]
    pub version: i32,
    pub kind: CollectionKind,
    #[schemars(length(min = 1, max = 80))]
    pub name: String,
    pub parent_id: Option<Uuid>,
    pub lead_member_id: Option<Uuid>,
    pub archived: bool,
}
