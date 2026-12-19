//! Weekly capacity and workload (plan 0005 T6, spec planning-time.md PT-6).
//! An admin records the hours a person is available in an
//! organization-local week (Monday to Sunday); the workload beside it is
//! read from task plans and time entries and has no table of its own.
//!
//! `member_capacity:manage` is `workspace:manage` (a human admin).
//! `member_capacity:read` follows the time-entry rule: an admin reads every
//! person, anyone else only themselves. Agents have no capacity read.
//!
//! The units stay apart: capacity and logged time are hours; planned work is
//! the calendar days of the person's open planned tasks that fall in the
//! week. A task counts for its worker when the worker is a person, else for
//! its owner. Rates and entry notes are never read.
use crate::{
    Db, MutationActor,
    time_tracking::{workspace_day, workspace_person},
    write::database_error,
};
use chrono::{Datelike, Duration, NaiveDate, Utc, Weekday};
use std::collections::HashMap;
use taff_contract::{CapacityInput, CapacityView, CapacityWeek, MemberCapacity, PersonCapacity};
use taff_domain::{Action, CoreError, Result};
use uuid::Uuid;

/// Weeks one read shows at most, and by default.
const MAX_WEEKS: u32 = 12;
const DEFAULT_WEEKS: u32 = 6;

/// What a capacity read asks for.
pub struct CapacityQuery {
    pub workspace_id: Uuid,
    /// Any day of the first week; the organization's today when absent.
    pub from: Option<NaiveDate>,
    pub weeks: Option<u32>,
    /// One person; every person the reader may see when absent.
    pub member_id: Option<Uuid>,
}

fn monday(day: NaiveDate) -> NaiveDate {
    day - Duration::days(i64::from(day.weekday().num_days_from_monday()))
}

/// Hours with at most two decimals, from 0 to 168.
fn hours(value: f64) -> Result<f64> {
    let cents = (value * 100.0).round();
    if !value.is_finite() || !(0.0..=168.0).contains(&value) || (value * 100.0 - cents).abs() > 1e-6
    {
        return Err(CoreError::InvalidInput);
    }
    Ok(cents / 100.0)
}

#[derive(sqlx::FromRow)]
struct PersonRow {
    id: Uuid,
    name: String,
}

#[derive(sqlx::FromRow)]
struct CapacityRow {
    member_id: Uuid,
    week_start_date: NaiveDate,
    hours: f64,
    version: i32,
}

#[derive(sqlx::FromRow)]
struct LoadRow {
    member_id: Uuid,
    week: NaiveDate,
    days: i64,
    tasks: i64,
}

#[derive(sqlx::FromRow)]
struct LoggedRow {
    member_id: Uuid,
    week: NaiveDate,
    minutes: i64,
}

impl Db {
    /// Capacity, planned task-days and logged hours per person and week.
    pub async fn capacity(&self, user_id: &str, query: CapacityQuery) -> Result<CapacityView> {
        let count = query.weeks.unwrap_or(DEFAULT_WEEKS);
        if !(1..=MAX_WEEKS).contains(&count) {
            return Err(CoreError::InvalidInput);
        }
        let mut tx = self.begin().await?;
        let person = workspace_person(&mut tx, user_id, query.workspace_id).await?;
        let manages = person.require(Action::WorkspaceManage).is_ok();
        let wanted = match query.member_id {
            Some(id) if id != person.id && !manages => return Err(CoreError::Forbidden),
            Some(id) => Some(id),
            None if manages => None,
            None => Some(person.id),
        };
        let today = workspace_day(&person.time_zone, Utc::now())?;
        let first = monday(query.from.unwrap_or(today));
        let weeks: Vec<NaiveDate> = (0..count)
            .map(|i| first + Duration::weeks(i64::from(i)))
            .collect();
        let last = first + Duration::weeks(i64::from(count)) - Duration::days(1);
        let people: Vec<PersonRow> = sqlx::query_as(
            "SELECT id, name FROM members
             WHERE workspace_id = $1 AND kind = 'person' AND ($2::uuid IS NULL OR id = $2)
             ORDER BY lower(name), id",
        )
        .bind(query.workspace_id)
        .bind(wanted)
        .fetch_all(&mut *tx)
        .await
        .map_err(database_error)?;
        if wanted.is_some() && people.is_empty() {
            return Err(CoreError::NotFound);
        }
        let ids: Vec<Uuid> = people.iter().map(|row| row.id).collect();
        let recorded: Vec<CapacityRow> = sqlx::query_as(
            "SELECT member_id, week_start_date, available_hours::float8 AS hours, version
             FROM member_capacity
             WHERE workspace_id = $1 AND member_id = ANY($2)
               AND week_start_date BETWEEN $3 AND $4",
        )
        .bind(query.workspace_id)
        .bind(&ids)
        .bind(first)
        .bind(last)
        .fetch_all(&mut *tx)
        .await
        .map_err(database_error)?;
        // A task's days run from its start for its duration, calendar days.
        let load: Vec<LoadRow> = sqlx::query_as(
            "WITH weeks AS (
               SELECT week::date AS week
               FROM generate_series($3::date, $4::date, interval '7 days') AS week
             ), planned AS (
               SELECT CASE WHEN worker.kind = 'person' THEN tasks.worker_id ELSE tasks.owner_id END
                        AS member_id,
                      task_plans.start_date AS first_day,
                      task_plans.start_date + task_plans.duration_days - 1 AS last_day
               FROM tasks
               JOIN task_plans ON task_plans.workspace_id = tasks.workspace_id
                              AND task_plans.id = tasks.id
                              AND task_plans.archived_at IS NULL
               LEFT JOIN projects ON projects.workspace_id = tasks.workspace_id
                                 AND projects.id = tasks.project_id
               LEFT JOIN members AS worker ON worker.workspace_id = tasks.workspace_id
                                          AND worker.id = tasks.worker_id
               WHERE tasks.workspace_id = $1 AND tasks.archived_at IS NULL
                 AND tasks.status <> 'done' AND projects.archived IS NOT TRUE
             )
             SELECT planned.member_id, weeks.week,
                    sum(LEAST(planned.last_day, weeks.week + 6)
                        - GREATEST(planned.first_day, weeks.week) + 1)::int8 AS days,
                    count(*)::int8 AS tasks
             FROM planned JOIN weeks
               ON planned.first_day <= weeks.week + 6 AND planned.last_day >= weeks.week
             WHERE planned.member_id = ANY($2)
             GROUP BY planned.member_id, weeks.week",
        )
        .bind(query.workspace_id)
        .bind(&ids)
        .bind(first)
        .bind(weeks[weeks.len() - 1])
        .fetch_all(&mut *tx)
        .await
        .map_err(database_error)?;
        let logged: Vec<LoggedRow> = sqlx::query_as(
            "SELECT person_id AS member_id,
                    (day - (extract(isodow from day)::int - 1))::date AS week,
                    sum(minutes)::int8 AS minutes
             FROM time_entries
             WHERE workspace_id = $1 AND person_id = ANY($2) AND day BETWEEN $3 AND $4
             GROUP BY 1, 2",
        )
        .bind(query.workspace_id)
        .bind(&ids)
        .bind(first)
        .bind(last)
        .fetch_all(&mut *tx)
        .await
        .map_err(database_error)?;
        tx.commit().await.map_err(database_error)?;
        let recorded: HashMap<(Uuid, NaiveDate), (f64, i32)> = recorded
            .into_iter()
            .map(|row| {
                (
                    (row.member_id, row.week_start_date),
                    (row.hours, row.version),
                )
            })
            .collect();
        let load: HashMap<(Uuid, NaiveDate), (i64, i64)> = load
            .into_iter()
            .map(|row| ((row.member_id, row.week), (row.days, row.tasks)))
            .collect();
        let logged: HashMap<(Uuid, NaiveDate), i64> = logged
            .into_iter()
            .map(|row| ((row.member_id, row.week), row.minutes))
            .collect();
        let people = people
            .into_iter()
            .map(|row| PersonCapacity {
                member_id: row.id,
                name: row.name,
                can_edit: manages,
                weeks: weeks
                    .iter()
                    .map(|&week| {
                        let key = (row.id, week);
                        let record = recorded.get(&key);
                        let (days, tasks) = load.get(&key).copied().unwrap_or_default();
                        let minutes = logged.get(&key).copied().unwrap_or_default();
                        CapacityWeek {
                            week_start: week,
                            available_hours: record.map(|(hours, _)| *hours),
                            version: record.map(|(_, version)| *version),
                            planned_days: i32::try_from(days).unwrap_or(i32::MAX),
                            planned_tasks: i32::try_from(tasks).unwrap_or(i32::MAX),
                            logged_hours: (minutes as f64 / 60.0 * 100.0).round() / 100.0,
                        }
                    })
                    .collect(),
            })
            .collect();
        Ok(CapacityView {
            workspace_id: query.workspace_id,
            time_zone: person.time_zone,
            today,
            weeks,
            people,
            can_manage: manages,
        })
    }

    /// An admin records the hours a person is available in one week.
    pub async fn set_capacity(
        &self,
        user_id: &str,
        member_id: Uuid,
        week_start: NaiveDate,
        input: CapacityInput,
    ) -> Result<MemberCapacity> {
        if week_start.weekday() != Weekday::Mon {
            return Err(CoreError::InvalidInput);
        }
        let hours = hours(input.available_hours)?;
        self.mutate(MutationActor::Person(user_id), async move |connection| {
            let workspace_id: Uuid = sqlx::query_scalar(
                "SELECT workspace_id FROM members WHERE id = $1 AND kind = 'person'",
            )
            .bind(member_id)
            .fetch_optional(&mut *connection)
            .await?
            .ok_or(CoreError::NotFound)?;
            let person = workspace_person(connection, user_id, workspace_id).await?;
            person.require(Action::WorkspaceManage)?;
            let row: Option<(f64, i32)> = match input.version {
                None => {
                    sqlx::query_as(
                        "INSERT INTO member_capacity
                             (workspace_id, member_id, week_start_date, available_hours)
                         VALUES ($1, $2, $3, $4::numeric)
                         ON CONFLICT (member_id, week_start_date) DO NOTHING
                         RETURNING available_hours::float8, version",
                    )
                    .bind(workspace_id)
                    .bind(member_id)
                    .bind(week_start)
                    .bind(hours)
                    .fetch_optional(&mut *connection)
                    .await?
                }
                Some(version) => {
                    sqlx::query_as(
                        "UPDATE member_capacity
                         SET available_hours = $3::numeric, version = version + 1,
                             updated_at = now()
                         WHERE member_id = $1 AND week_start_date = $2 AND version = $4
                         RETURNING available_hours::float8, version",
                    )
                    .bind(member_id)
                    .bind(week_start)
                    .bind(hours)
                    .bind(version)
                    .fetch_optional(&mut *connection)
                    .await?
                }
            };
            let (available_hours, version) = row.ok_or(CoreError::Conflict)?;
            Ok(MemberCapacity {
                member_id,
                week_start,
                available_hours,
                version,
            })
        })
        .await
    }
}
