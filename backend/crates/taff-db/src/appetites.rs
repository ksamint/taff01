//! Appetite and scope (plan 0005 T4, spec planning-time.md PT-4). A project's
//! editor sets a time budget in days for the project or one of its phases and
//! marks tasks must-have or nice-to-have inside it. The plan's dates never
//! change: the live forecast is read against the appetite, and nice-to-have
//! tasks that are not done are flagged for review while it runs over.
//!
//! `appetite:read` is the timeline's read (`workspace:read` on the project's
//! organization). `appetite:manage` is the baseline save rule: a human admin
//! or the project's current lead who is not a guest, on a project that is not
//! archived. Forecasts are read in the organization's time zone, so everyone
//! and every agent sees the same numbers.
use crate::{
    Db, MutationActor,
    agent_access::require_current_agent_reader,
    plan_baselines::{ProjectReader, reader, saves},
    timeline::{organization_zone, plan_model},
    write::database_error,
};
use chrono::NaiveDate;
use serde_json::Value;
use sqlx::PgConnection;
use std::collections::HashMap;
use taff_contract::{
    Appetite, AppetiteEdit, AppetiteInput, ProjectAppetites, ScopeImportance, ScopeInput,
    ScopedTask,
};
use taff_domain::{Action, Actor, CoreError, ResolvedAgent, Resource, Result, can};
use uuid::Uuid;

/// Tasks one appetite holds.
const MAX_SCOPE: i64 = 2000;

fn days(value: i32) -> Result<i32> {
    if (1..=1000).contains(&value) {
        Ok(value)
    } else {
        Err(CoreError::InvalidInput)
    }
}

#[derive(sqlx::FromRow)]
struct AppetiteRow {
    id: Uuid,
    workspace_id: Uuid,
    project_id: Uuid,
    phase_id: Option<Uuid>,
    phase_name: Option<String>,
    phase_start: Option<NaiveDate>,
    days: i32,
    version: i32,
}

#[derive(sqlx::FromRow)]
struct ScopeRow {
    appetite_id: Uuid,
    task_id: Uuid,
    number: i32,
    title: String,
    status: String,
    importance: String,
    version: i32,
}

/// The live plan's first day, its forecast finish and each task's forecast
/// finish.
struct Forecast {
    start: Option<NaiveDate>,
    end: Option<NaiveDate>,
    tasks: HashMap<Uuid, Option<NaiveDate>>,
}

fn date(value: &Value) -> Option<NaiveDate> {
    value
        .as_str()
        .and_then(|text| NaiveDate::parse_from_str(text, "%Y-%m-%d").ok())
}

fn forecast(model: &Value) -> Forecast {
    let tasks = model["items"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|item| item["kind"] == "task")
        .filter_map(|item| {
            let id = item["id"]
                .as_str()
                .and_then(|id| Uuid::parse_str(id).ok())?;
            Some((id, date(&item["forecastEnd"])))
        })
        .collect();
    Forecast {
        start: date(&model["risk"]["start"]),
        end: date(&model["risk"]["forecastEnd"]),
        tasks,
    }
}

fn view(row: AppetiteRow, scope: Vec<ScopeRow>, plan: &Forecast) -> Appetite {
    let start = if row.phase_id.is_some() {
        row.phase_start
    } else {
        plan.start
    };
    let mut tasks: Vec<(ScopeRow, ScopeImportance, Option<NaiveDate>)> = scope
        .into_iter()
        .map(|task| {
            let importance =
                ScopeImportance::parse(&task.importance).unwrap_or(ScopeImportance::Must);
            let end = plan.tasks.get(&task.task_id).copied().flatten();
            (task, importance, end)
        })
        .collect();
    let latest = |only: Option<ScopeImportance>| {
        tasks
            .iter()
            .filter(|(_, importance, _)| only.is_none_or(|only| *importance == only))
            .filter_map(|(_, _, end)| *end)
            .max()
    };
    let forecast_end = if tasks.is_empty() && row.phase_id.is_none() {
        plan.end
    } else {
        latest(None)
    };
    let must_forecast_end = latest(Some(ScopeImportance::Must));
    let forecast_days = start.zip(forecast_end).map(|(start, end)| {
        i32::try_from((end - start).num_days() + 1)
            .unwrap_or(i32::MAX)
            .max(0)
    });
    let over_days = forecast_days.map_or(0, |forecast| (forecast - row.days).max(0));
    tasks.sort_by_key(|(task, importance, _)| (*importance != ScopeImportance::Must, task.number));
    Appetite {
        id: row.id,
        workspace_id: row.workspace_id,
        project_id: row.project_id,
        phase_id: row.phase_id,
        phase_name: row.phase_name,
        days: row.days,
        version: row.version,
        start,
        forecast_end,
        must_forecast_end,
        forecast_days,
        over_days,
        tasks: tasks
            .into_iter()
            .map(|(task, importance, end)| ScopedTask {
                review: over_days > 0
                    && importance == ScopeImportance::Nice
                    && task.status != "done",
                task_id: task.task_id,
                number: task.number,
                title: task.title,
                status: task.status,
                importance,
                version: task.version,
                forecast_end: end,
            })
            .collect(),
    }
}

/// The project's appetites (the project's own first, then by phase), or the
/// one `only` names, read against the live plan as `actor` sees it.
async fn load(
    connection: &mut PgConnection,
    workspace_id: Uuid,
    project_id: Uuid,
    actor: Actor,
    only: Option<Uuid>,
) -> Result<Vec<Appetite>> {
    let rows: Vec<AppetiteRow> = sqlx::query_as(
        "SELECT appetites.id, appetites.workspace_id, appetites.project_id, appetites.phase_id,
                project_phases.name AS phase_name, project_phases.start_date AS phase_start,
                appetites.days, appetites.version
         FROM appetites LEFT JOIN project_phases ON project_phases.id = appetites.phase_id
         WHERE appetites.workspace_id = $1 AND appetites.project_id = $2
           AND ($3::uuid IS NULL OR appetites.id = $3)
         ORDER BY appetites.phase_id IS NOT NULL, project_phases.position, appetites.id",
    )
    .bind(workspace_id)
    .bind(project_id)
    .bind(only)
    .fetch_all(&mut *connection)
    .await
    .map_err(database_error)?;
    if rows.is_empty() {
        return Ok(Vec::new());
    }
    let ids: Vec<Uuid> = rows.iter().map(|row| row.id).collect();
    let scope: Vec<ScopeRow> = sqlx::query_as(
        "SELECT task_scope.appetite_id, tasks.id AS task_id, tasks.number, tasks.title,
                tasks.status::text AS status, task_scope.importance, task_scope.version
         FROM task_scope
         JOIN tasks ON tasks.workspace_id = task_scope.workspace_id
                   AND tasks.id = task_scope.task_id
         WHERE task_scope.appetite_id = ANY($1) AND tasks.archived_at IS NULL
         ORDER BY tasks.number",
    )
    .bind(&ids)
    .fetch_all(&mut *connection)
    .await
    .map_err(database_error)?;
    let time_zone = organization_zone(connection, workspace_id).await?;
    let model = plan_model(connection, workspace_id, project_id, actor, &time_zone).await?;
    let plan = forecast(&model);
    let mut grouped: HashMap<Uuid, Vec<ScopeRow>> = HashMap::new();
    for task in scope {
        grouped.entry(task.appetite_id).or_default().push(task);
    }
    Ok(rows
        .into_iter()
        .map(|row| {
            let scope = grouped.remove(&row.id).unwrap_or_default();
            view(row, scope, &plan)
        })
        .collect())
}

/// The project an appetite belongs to.
async fn appetite_project(connection: &mut PgConnection, id: Uuid) -> Result<Uuid> {
    sqlx::query_scalar("SELECT project_id FROM appetites WHERE id = $1")
        .bind(id)
        .fetch_optional(connection)
        .await
        .map_err(database_error)?
        .ok_or(CoreError::NotFound)
}

fn workspace(workspace_id: Uuid) -> Resource {
    Resource {
        workspace_id: Some(workspace_id.to_string()),
        ..Resource::default()
    }
}

/// The person may set the project's appetites, under the project's lock.
async fn manager(
    connection: &mut PgConnection,
    user_id: &str,
    project_id: Uuid,
) -> Result<ProjectReader> {
    let reader = reader(connection, user_id, project_id).await?;
    if !saves(&reader) {
        return Err(if reader.archived {
            CoreError::Conflict
        } else {
            CoreError::Forbidden
        });
    }
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended('taff:appetites:' || $1::text, 0))")
        .bind(project_id)
        .execute(&mut *connection)
        .await
        .map_err(database_error)?;
    Ok(reader)
}

async fn one(
    connection: &mut PgConnection,
    workspace_id: Uuid,
    project_id: Uuid,
    actor: Actor,
    id: Uuid,
) -> Result<Appetite> {
    load(connection, workspace_id, project_id, actor, Some(id))
        .await?
        .pop()
        .ok_or(CoreError::NotFound)
}

impl Db {
    /// A project's appetites for whoever may read its timeline.
    pub async fn project_appetites(
        &self,
        user_id: &str,
        project_id: Uuid,
    ) -> Result<ProjectAppetites> {
        let mut transaction = self.begin().await?;
        let reader = reader(&mut transaction, user_id, project_id).await?;
        let can_manage = saves(&reader);
        let appetites = load(
            &mut transaction,
            reader.workspace_id,
            project_id,
            reader.actor,
            None,
        )
        .await?;
        transaction.commit().await.map_err(database_error)?;
        Ok(ProjectAppetites {
            appetites,
            can_manage,
        })
    }

    /// One appetite against the live plan.
    pub async fn appetite(&self, user_id: &str, id: Uuid) -> Result<Appetite> {
        let mut transaction = self.begin().await?;
        let project_id = appetite_project(&mut transaction, id).await?;
        let reader = reader(&mut transaction, user_id, project_id).await?;
        let found = one(
            &mut transaction,
            reader.workspace_id,
            project_id,
            reader.actor,
            id,
        )
        .await?;
        transaction.commit().await.map_err(database_error)?;
        Ok(found)
    }

    /// The project's appetites for an agent of its organization
    /// (`projects.appetites.list`).
    pub async fn agent_project_appetites(
        &self,
        agent: &ResolvedAgent,
        project_id: Uuid,
    ) -> Result<Vec<Appetite>> {
        let mut transaction = self.read_snapshot().await?;
        let actor = require_current_agent_reader(&mut transaction, agent).await?;
        let workspace_id: Uuid =
            sqlx::query_scalar("SELECT workspace_id FROM projects WHERE id = $1")
                .bind(project_id)
                .fetch_optional(&mut *transaction)
                .await
                .map_err(database_error)?
                .ok_or(CoreError::Forbidden)?;
        if !can(
            Some(&actor),
            Action::WorkspaceRead,
            &workspace(workspace_id),
        ) {
            return Err(CoreError::Forbidden);
        }
        let appetites = load(&mut transaction, workspace_id, project_id, actor, None).await?;
        transaction.commit().await.map_err(database_error)?;
        Ok(appetites)
    }

    /// The project's editor sets an appetite for the project or one of its
    /// phases; a second one for the same project or phase is a conflict.
    pub async fn create_appetite(&self, user_id: &str, input: AppetiteInput) -> Result<Appetite> {
        let days = days(input.days)?;
        let project_id = input.project_id;
        self.mutate(MutationActor::Person(user_id), async move |connection| {
            let manager = manager(connection, user_id, project_id).await?;
            let (workspace_id, actor) = (manager.workspace_id, manager.actor);
            if let Some(phase_id) = input.phase_id {
                let found: Option<i32> = sqlx::query_scalar(
                    "SELECT 1 FROM project_phases
                     WHERE id = $1 AND workspace_id = $2 AND project_id = $3",
                )
                .bind(phase_id)
                .bind(workspace_id)
                .bind(project_id)
                .fetch_optional(&mut *connection)
                .await?;
                if found.is_none() {
                    return Err(CoreError::InvalidInput.into());
                }
            }
            let id: Option<Uuid> = sqlx::query_scalar(
                "INSERT INTO appetites (workspace_id, project_id, phase_id, days, created_by)
                 VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING RETURNING id",
            )
            .bind(workspace_id)
            .bind(project_id)
            .bind(input.phase_id)
            .bind(days)
            .bind(manager.member_id)
            .fetch_optional(&mut *connection)
            .await?;
            let id = id.ok_or(CoreError::Conflict)?;
            Ok(one(connection, workspace_id, project_id, actor, id).await?)
        })
        .await
    }

    /// Change the appetite's days; the plan's dates stay as they are.
    pub async fn edit_appetite(
        &self,
        user_id: &str,
        id: Uuid,
        edit: AppetiteEdit,
    ) -> Result<Appetite> {
        let days = days(edit.days)?;
        self.mutate(MutationActor::Person(user_id), async move |connection| {
            let project_id = appetite_project(connection, id).await?;
            let ProjectReader {
                workspace_id,
                actor,
                ..
            } = manager(connection, user_id, project_id).await?;
            let updated = sqlx::query(
                "UPDATE appetites SET days = $2, version = version + 1, updated_at = now()
                 WHERE id = $1 AND version = $3",
            )
            .bind(id)
            .bind(days)
            .bind(edit.version)
            .execute(&mut *connection)
            .await?;
            if updated.rows_affected() == 0 {
                return Err(CoreError::Conflict.into());
            }
            Ok(one(connection, workspace_id, project_id, actor, id).await?)
        })
        .await
    }

    /// Mark one of the project's tasks must-have or nice-to-have inside the
    /// appetite. Setting the same importance again changes nothing.
    pub async fn set_task_scope(
        &self,
        user_id: &str,
        id: Uuid,
        task_id: Uuid,
        input: ScopeInput,
    ) -> Result<Appetite> {
        self.mutate(MutationActor::Person(user_id), async move |connection| {
            let project_id = appetite_project(connection, id).await?;
            let ProjectReader {
                workspace_id,
                actor,
                ..
            } = manager(connection, user_id, project_id).await?;
            let task: Option<i32> = sqlx::query_scalar(
                "SELECT 1 FROM tasks
                 WHERE id = $1 AND workspace_id = $2 AND project_id = $3 AND archived_at IS NULL",
            )
            .bind(task_id)
            .bind(workspace_id)
            .bind(project_id)
            .fetch_optional(&mut *connection)
            .await?;
            if task.is_none() {
                return Err(CoreError::InvalidInput.into());
            }
            let held: i64 = sqlx::query_scalar(
                "SELECT count(*) FROM task_scope WHERE appetite_id = $1 AND task_id <> $2",
            )
            .bind(id)
            .bind(task_id)
            .fetch_one(&mut *connection)
            .await?;
            if held >= MAX_SCOPE {
                return Err(CoreError::Conflict.into());
            }
            sqlx::query(
                "INSERT INTO task_scope (workspace_id, appetite_id, task_id, importance)
                 VALUES ($1, $2, $3, $4)
                 ON CONFLICT (appetite_id, task_id) DO UPDATE
                 SET importance = EXCLUDED.importance, version = task_scope.version + 1,
                     updated_at = now()
                 WHERE task_scope.importance <> EXCLUDED.importance",
            )
            .bind(workspace_id)
            .bind(id)
            .bind(task_id)
            .bind(input.importance.as_str())
            .execute(&mut *connection)
            .await?;
            Ok(one(connection, workspace_id, project_id, actor, id).await?)
        })
        .await
    }

    /// Take a task out of the appetite; taking it out again changes nothing.
    pub async fn remove_task_scope(
        &self,
        user_id: &str,
        id: Uuid,
        task_id: Uuid,
    ) -> Result<Appetite> {
        self.mutate(MutationActor::Person(user_id), async move |connection| {
            let project_id = appetite_project(connection, id).await?;
            let ProjectReader {
                workspace_id,
                actor,
                ..
            } = manager(connection, user_id, project_id).await?;
            sqlx::query("DELETE FROM task_scope WHERE appetite_id = $1 AND task_id = $2")
                .bind(id)
                .bind(task_id)
                .execute(&mut *connection)
                .await?;
            Ok(one(connection, workspace_id, project_id, actor, id).await?)
        })
        .await
    }
}
