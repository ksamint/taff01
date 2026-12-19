use chrono::NaiveDate;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

/// Plan 0005 T6 (spec planning-time.md PT-6): one person in one
/// organization-local week. The units stay apart: capacity and logged time
/// are hours, planned work is task-days.
#[derive(Debug, Deserialize, JsonSchema, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CapacityWeek {
    /// The Monday the week starts on.
    pub week_start: NaiveDate,
    /// Hours available that week; null when nobody recorded it.
    #[schemars(range(min = 0.0, max = 168.0))]
    pub available_hours: Option<f64>,
    /// The record's version; null when nobody recorded it.
    pub version: Option<i32>,
    /// Days of the person's open planned tasks that fall in the week.
    #[schemars(range(min = 0))]
    pub planned_days: i32,
    /// Open planned tasks with at least one day in the week.
    #[schemars(range(min = 0))]
    pub planned_tasks: i32,
    /// Hours the person logged on days of the week.
    #[schemars(range(min = 0.0))]
    pub logged_hours: f64,
}

/// One person's weeks.
#[derive(Debug, Deserialize, JsonSchema, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PersonCapacity {
    pub member_id: Uuid,
    pub name: String,
    pub can_edit: bool,
    pub weeks: Vec<CapacityWeek>,
}

/// Capacity and workload for the weeks asked: every person for an admin,
/// only themselves for anyone else.
#[derive(Debug, Deserialize, JsonSchema, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CapacityView {
    pub workspace_id: Uuid,
    pub time_zone: String,
    /// Today in the organization's time zone.
    pub today: NaiveDate,
    /// The Mondays shown, oldest first.
    #[schemars(length(min = 1, max = 12))]
    pub weeks: Vec<NaiveDate>,
    pub people: Vec<PersonCapacity>,
    pub can_manage: bool,
}

/// Hours for one week; `version` is the record's current version, or null
/// to create it.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CapacityInput {
    #[schemars(range(min = 0.0, max = 168.0))]
    pub available_hours: f64,
    pub version: Option<i32>,
}

/// A recorded week.
#[derive(Debug, Deserialize, JsonSchema, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MemberCapacity {
    pub member_id: Uuid,
    pub week_start: NaiveDate,
    pub available_hours: f64,
    pub version: i32,
}
