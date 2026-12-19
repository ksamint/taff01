//! Plan 0005 T3 (spec planning-time.md PT-3): cycles per team. An admin, or a
//! human member of the team who is not a guest, plans the team's cycles and
//! adds or removes tasks they may edit. A task sits in at most one open cycle;
//! closing a cycle copies its unfinished tasks to the next one and keeps its
//! own links as history. Anyone in the organization but a guest reads.
use crate::{
    Db, MutationActor, MutationError, agent_access::require_current_agent_reader,
    collections::reads, task_criteria::person, write::database_error,
};
use chrono::{DateTime, NaiveDate, Utc};
use sqlx::PgConnection;
use taff_contract::{
    AgentCycle, Cycle, CycleCandidate, CycleClose, CycleDetail, CycleEdit, CycleInput, CycleTask,
    TeamCycles,
};
use taff_domain::{
    Action, Actor, CoreError, MemberKind, ResolvedAgent, Resource, Result, Role, can,
};
use uuid::Uuid;

/// At most this many cycles per team, and candidate tasks offered at once.
const MAX_CYCLES: i64 = 500;
const MAX_CANDIDATES: i64 = 200;

#[derive(sqlx::FromRow)]
struct CycleRow {
    id: Uuid,
    workspace_id: Uuid,
    team_id: Uuid,
    name: String,
    start_date: NaiveDate,
    end_date: NaiveDate,
    closed_at: Option<DateTime<Utc>>,
    carried_to_id: Option<Uuid>,
    version: i32,
    task_count: i64,
    done_count: i64,
}

impl From<CycleRow> for Cycle {
    fn from(row: CycleRow) -> Self {
        Self {
            id: row.id,
            workspace_id: row.workspace_id,
            team_id: row.team_id,
            name: row.name,
            start_date: row.start_date,
            end_date: row.end_date,
            closed_at: row.closed_at,
            carried_to_id: row.carried_to_id,
            version: row.version,
            task_count: row.task_count,
            done_count: row.done_count,
        }
    }
}

const SELECT: &str = "SELECT cycles.id, cycles.workspace_id, cycles.team_id, cycles.name,
        cycles.start_date, cycles.end_date, cycles.closed_at, cycles.carried_to_id,
        cycles.version,
        (SELECT count(*) FROM cycle_tasks JOIN tasks ON tasks.workspace_id = cycle_tasks.workspace_id
           AND tasks.id = cycle_tasks.task_id AND tasks.archived_at IS NULL
         WHERE cycle_tasks.cycle_id = cycles.id) AS task_count,
        (SELECT count(*) FROM cycle_tasks JOIN tasks ON tasks.workspace_id = cycle_tasks.workspace_id
           AND tasks.id = cycle_tasks.task_id AND tasks.archived_at IS NULL AND tasks.status = 'done'
         WHERE cycle_tasks.cycle_id = cycles.id) AS done_count
     FROM cycles";

fn workspace(workspace_id: Uuid) -> Resource {
    Resource {
        workspace_id: Some(workspace_id.to_string()),
        ..Resource::default()
    }
}

/// The name without surrounding white space, as JavaScript `trim()` leaves it.
fn validate_name(name: &str) -> Result<String> {
    let name =
        name.trim_matches(|c: char| c == '\u{feff}' || (c.is_whitespace() && c != '\u{0085}'));
    if name.is_empty() || name.chars().count() > 80 || name.contains('\0') {
        Err(CoreError::InvalidInput)
    } else {
        Ok(name.to_owned())
    }
}

fn validate_dates(start: NaiveDate, end: NaiveDate) -> Result<()> {
    if start > end || (end - start).num_days() > 366 {
        Err(CoreError::InvalidInput)
    } else {
        Ok(())
    }
}

async fn one(connection: &mut PgConnection, id: Uuid) -> Result<Cycle> {
    sqlx::query_as::<_, CycleRow>(&format!("{SELECT} WHERE cycles.id = $1"))
        .bind(id)
        .fetch_optional(connection)
        .await
        .map_err(database_error)?
        .map(Cycle::from)
        .ok_or(CoreError::NotFound)
}

async fn team_cycles(connection: &mut PgConnection, team_id: Uuid) -> Result<Vec<Cycle>> {
    Ok(sqlx::query_as::<_, CycleRow>(&format!(
        "{SELECT} WHERE cycles.team_id = $1 ORDER BY cycles.start_date DESC, cycles.id LIMIT $2"
    ))
    .bind(team_id)
    .bind(MAX_CYCLES)
    .fetch_all(connection)
    .await
    .map_err(database_error)?
    .into_iter()
    .map(Cycle::from)
    .collect())
}

/// The team (workspace, archived) or not found.
async fn team(connection: &mut PgConnection, team_id: Uuid) -> Result<(Uuid, bool)> {
    sqlx::query_as("SELECT workspace_id, archived_at IS NOT NULL FROM teams WHERE id = $1")
        .bind(team_id)
        .fetch_optional(connection)
        .await
        .map_err(database_error)?
        .ok_or(CoreError::NotFound)
}

/// `cycle:manage`: a human admin, or a human member of the team who is not a guest.
async fn manages(
    connection: &mut PgConnection,
    actor: &Actor,
    member: Uuid,
    team_id: Uuid,
) -> Result<bool> {
    if actor.kind != MemberKind::Person || actor.role == Role::Guest {
        return Ok(false);
    }
    if actor.role == Role::Admin {
        return Ok(true);
    }
    sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM team_members WHERE team_id = $1 AND member_id = $2)",
    )
    .bind(team_id)
    .bind(member)
    .fetch_one(connection)
    .await
    .map_err(database_error)
}

/// The reader of a team's cycles: a person of its organization who is not a
/// guest. Elsewhere the team does not exist.
async fn reader(
    connection: &mut PgConnection,
    user_id: &str,
    team_id: Uuid,
) -> Result<(Uuid, Uuid, Actor, bool)> {
    let (workspace_id, archived) = team(connection, team_id).await?;
    let (member, actor) = person(connection, user_id, workspace_id)
        .await
        .map_err(|_| CoreError::NotFound)?;
    if !reads(&actor, workspace_id) {
        return Err(if actor.role == Role::Guest {
            CoreError::Forbidden
        } else {
            CoreError::NotFound
        });
    }
    Ok((workspace_id, member, actor, archived))
}

/// The person who plans the team's cycles, locked against concurrent plans.
async fn planner(
    connection: &mut PgConnection,
    user_id: &str,
    team_id: Uuid,
) -> std::result::Result<(Uuid, Actor), MutationError> {
    let (workspace_id, member, actor, archived) = reader(connection, user_id, team_id).await?;
    if !manages(connection, &actor, member, team_id).await? {
        return Err(CoreError::Forbidden.into());
    }
    if archived {
        return Err(CoreError::Conflict.into());
    }
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended('taff:cycles:' || $1::text, 0))")
        .bind(team_id)
        .execute(&mut *connection)
        .await?;
    Ok((workspace_id, actor))
}

/// The cycle's team, read without a lock.
async fn cycle_team(connection: &mut PgConnection, id: Uuid) -> Result<Uuid> {
    sqlx::query_scalar("SELECT team_id FROM cycles WHERE id = $1")
        .bind(id)
        .fetch_optional(connection)
        .await
        .map_err(database_error)?
        .ok_or(CoreError::NotFound)
}

async fn overlaps(
    connection: &mut PgConnection,
    team_id: Uuid,
    except: Option<Uuid>,
    start: NaiveDate,
    end: NaiveDate,
) -> Result<bool> {
    sqlx::query_scalar(
        "SELECT EXISTS (
             SELECT 1 FROM cycles
             WHERE team_id = $1 AND ($2::uuid IS NULL OR id <> $2)
               AND start_date <= $4 AND end_date >= $3)",
    )
    .bind(team_id)
    .bind(except)
    .bind(start)
    .bind(end)
    .fetch_one(connection)
    .await
    .map_err(database_error)
}

#[derive(sqlx::FromRow)]
struct TaskRow {
    id: Uuid,
    number: i32,
    title: String,
    status: String,
    project_id: Option<Uuid>,
    project_name: Option<String>,
    owner_id: Uuid,
    worker_id: Option<Uuid>,
}

fn task_resource(workspace_id: Uuid, task: &TaskRow) -> Resource {
    Resource {
        workspace_id: Some(workspace_id.to_string()),
        task_id: Some(task.id.to_string()),
        owner_id: Some(task.owner_id.to_string()),
        worker_id: task.worker_id.map(|id| id.to_string()),
        ..Resource::default()
    }
}

const TASKS: &str = "SELECT tasks.id, tasks.number, tasks.title, tasks.status::text AS status,
        tasks.project_id, projects.name AS project_name, tasks.owner_id, tasks.worker_id
     FROM cycle_tasks
     JOIN tasks ON tasks.workspace_id = cycle_tasks.workspace_id AND tasks.id = cycle_tasks.task_id
               AND tasks.archived_at IS NULL
     LEFT JOIN projects ON projects.workspace_id = tasks.workspace_id AND projects.id = tasks.project_id";

async fn cycle_tasks(
    connection: &mut PgConnection,
    workspace_id: Uuid,
    cycle_id: Uuid,
    actor: &Actor,
    editable: bool,
) -> Result<Vec<CycleTask>> {
    let rows = sqlx::query_as::<_, TaskRow>(&format!(
        "{TASKS} WHERE cycle_tasks.cycle_id = $1 ORDER BY tasks.number"
    ))
    .bind(cycle_id)
    .fetch_all(connection)
    .await
    .map_err(database_error)?;
    Ok(rows
        .into_iter()
        .map(|row| {
            let can_edit = editable
                && can(
                    Some(actor),
                    Action::TaskEdit,
                    &task_resource(workspace_id, &row),
                );
            CycleTask {
                id: row.id,
                number: row.number,
                title: row.title,
                status: row.status,
                project_id: row.project_id,
                project_name: row.project_name,
                owner_id: row.owner_id,
                can_edit,
            }
        })
        .collect())
}

/// Open tasks of the team's active projects in no open cycle of the team that
/// the reader may edit, newest first.
async fn candidates(
    connection: &mut PgConnection,
    workspace_id: Uuid,
    team_id: Uuid,
    actor: &Actor,
) -> Result<Vec<CycleCandidate>> {
    let rows = sqlx::query_as::<_, TaskRow>(
        "SELECT tasks.id, tasks.number, tasks.title, tasks.status::text AS status,
                tasks.project_id, projects.name AS project_name, tasks.owner_id, tasks.worker_id
         FROM project_teams
         JOIN projects ON projects.workspace_id = project_teams.workspace_id
                      AND projects.id = project_teams.project_id AND projects.archived = false
         JOIN tasks ON tasks.workspace_id = projects.workspace_id AND tasks.project_id = projects.id
                   AND tasks.archived_at IS NULL AND tasks.status <> 'done'
         WHERE project_teams.workspace_id = $1 AND project_teams.team_id = $2
           AND NOT EXISTS (
               SELECT 1 FROM cycle_tasks JOIN cycles ON cycles.id = cycle_tasks.cycle_id
               WHERE cycle_tasks.task_id = tasks.id AND cycles.team_id = $2
                 AND cycles.closed_at IS NULL)
         ORDER BY tasks.number DESC
         LIMIT 2000",
    )
    .bind(workspace_id)
    .bind(team_id)
    .fetch_all(connection)
    .await
    .map_err(database_error)?;
    Ok(rows
        .into_iter()
        .filter(|row| {
            can(
                Some(actor),
                Action::TaskEdit,
                &task_resource(workspace_id, row),
            )
        })
        .take(MAX_CANDIDATES as usize)
        .map(|row| CycleCandidate {
            id: row.id,
            number: row.number,
            title: row.title,
            project_name: row.project_name,
        })
        .collect())
}

/// A task of the team's projects that the planner may edit, locked.
async fn editable_task(
    connection: &mut PgConnection,
    workspace_id: Uuid,
    team_id: Uuid,
    task_id: Uuid,
    actor: &Actor,
) -> std::result::Result<(), MutationError> {
    let row = sqlx::query_as::<_, TaskRow>(
        "SELECT tasks.id, tasks.number, tasks.title, tasks.status::text AS status,
                tasks.project_id, NULL::text AS project_name, tasks.owner_id, tasks.worker_id
         FROM tasks
         WHERE tasks.workspace_id = $1 AND tasks.id = $2 AND tasks.archived_at IS NULL
         FOR UPDATE OF tasks",
    )
    .bind(workspace_id)
    .bind(task_id)
    .fetch_optional(&mut *connection)
    .await?
    .ok_or(CoreError::NotFound)?;
    if !can(
        Some(actor),
        Action::TaskEdit,
        &task_resource(workspace_id, &row),
    ) {
        return Err(CoreError::Forbidden.into());
    }
    let in_team: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM project_teams
                        WHERE workspace_id = $1 AND team_id = $2 AND project_id = $3)",
    )
    .bind(workspace_id)
    .bind(team_id)
    .bind(row.project_id)
    .fetch_one(connection)
    .await?;
    if in_team {
        Ok(())
    } else {
        Err(CoreError::InvalidInput.into())
    }
}

/// The open cycle a planner changes, locked. A closed cycle is history.
async fn open_cycle(
    connection: &mut PgConnection,
    user_id: &str,
    id: Uuid,
) -> std::result::Result<(Uuid, Uuid, Actor, CycleLock), MutationError> {
    let team_id = cycle_team(connection, id).await?;
    let (workspace_id, actor) = planner(connection, user_id, team_id).await?;
    let lock = lock(connection, id).await?;
    Ok((workspace_id, team_id, actor, lock))
}

#[derive(sqlx::FromRow)]
struct CycleLock {
    version: i32,
    closed: bool,
    carried_to_id: Option<Uuid>,
}

async fn lock(connection: &mut PgConnection, id: Uuid) -> Result<CycleLock> {
    sqlx::query_as(
        "SELECT version, closed_at IS NOT NULL AS closed, carried_to_id
         FROM cycles WHERE id = $1 FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(connection)
    .await
    .map_err(database_error)?
    .ok_or(CoreError::NotFound)
}

impl Db {
    /// A team's cycles, newest first.
    pub async fn team_cycles(&self, user_id: &str, team_id: Uuid) -> Result<TeamCycles> {
        let mut transaction = self.begin().await?;
        let (_, member, actor, archived) = reader(&mut transaction, user_id, team_id).await?;
        let can_manage = !archived && manages(&mut transaction, &actor, member, team_id).await?;
        let cycles = team_cycles(&mut transaction, team_id).await?;
        transaction.commit().await.map_err(database_error)?;
        Ok(TeamCycles {
            team_id,
            cycles,
            can_manage,
        })
    }

    /// One cycle with its tasks, and what the reader may add to it.
    pub async fn cycle(&self, user_id: &str, id: Uuid) -> Result<CycleDetail> {
        let mut transaction = self.begin().await?;
        let team_id = cycle_team(&mut transaction, id).await?;
        let (workspace_id, member, actor, archived) =
            reader(&mut transaction, user_id, team_id).await?;
        let cycle = one(&mut transaction, id).await?;
        let can_manage = !archived
            && cycle.closed_at.is_none()
            && manages(&mut transaction, &actor, member, team_id).await?;
        let tasks = cycle_tasks(&mut transaction, workspace_id, id, &actor, can_manage).await?;
        let candidates = if can_manage {
            candidates(&mut transaction, workspace_id, team_id, &actor).await?
        } else {
            Vec::new()
        };
        transaction.commit().await.map_err(database_error)?;
        Ok(CycleDetail {
            cycle,
            tasks,
            candidates,
            can_manage,
        })
    }

    /// A team's cycles and their tasks for an agent (`cycles.list`).
    pub async fn agent_team_cycles(
        &self,
        agent: &ResolvedAgent,
        team_id: Uuid,
    ) -> Result<Vec<AgentCycle>> {
        let mut transaction = self.read_snapshot().await?;
        let actor = require_current_agent_reader(&mut transaction, agent).await?;
        let (workspace_id, _) = team(&mut transaction, team_id).await?;
        if actor.workspace_id != workspace_id.to_string()
            || !reads(&actor, workspace_id)
            || !can(
                Some(&actor),
                Action::WorkspaceRead,
                &workspace(workspace_id),
            )
        {
            return Err(CoreError::NotFound);
        }
        let mut result = Vec::new();
        for cycle in team_cycles(&mut transaction, team_id).await? {
            let tasks =
                cycle_tasks(&mut transaction, workspace_id, cycle.id, &actor, false).await?;
            result.push(AgentCycle { cycle, tasks });
        }
        transaction.commit().await.map_err(database_error)?;
        Ok(result)
    }

    pub async fn create_cycle(&self, user_id: &str, input: CycleInput) -> Result<Cycle> {
        let name = validate_name(&input.name)?;
        validate_dates(input.start_date, input.end_date)?;
        self.mutate(MutationActor::Person(user_id), async move |connection| {
            let (workspace_id, _) = planner(connection, user_id, input.team_id).await?;
            let count: i64 = sqlx::query_scalar("SELECT count(*) FROM cycles WHERE team_id = $1")
                .bind(input.team_id)
                .fetch_one(&mut *connection)
                .await?;
            if count >= MAX_CYCLES
                || overlaps(
                    connection,
                    input.team_id,
                    None,
                    input.start_date,
                    input.end_date,
                )
                .await?
            {
                return Err(CoreError::Conflict.into());
            }
            let id: Uuid = sqlx::query_scalar(
                "INSERT INTO cycles (workspace_id, team_id, name, start_date, end_date)
                 VALUES ($1, $2, $3, $4, $5) RETURNING id",
            )
            .bind(workspace_id)
            .bind(input.team_id)
            .bind(&name)
            .bind(input.start_date)
            .bind(input.end_date)
            .fetch_one(&mut *connection)
            .await?;
            Ok(one(connection, id).await?)
        })
        .await
    }

    pub async fn edit_cycle(&self, user_id: &str, id: Uuid, input: CycleEdit) -> Result<Cycle> {
        let name = validate_name(&input.name)?;
        validate_dates(input.start_date, input.end_date)?;
        self.mutate(MutationActor::Person(user_id), async move |connection| {
            let (_, team_id, _, lock) = open_cycle(connection, user_id, id).await?;
            if lock.closed
                || lock.version != input.version
                || overlaps(
                    connection,
                    team_id,
                    Some(id),
                    input.start_date,
                    input.end_date,
                )
                .await?
            {
                return Err(CoreError::Conflict.into());
            }
            sqlx::query(
                "UPDATE cycles SET name = $2, start_date = $3, end_date = $4,
                        version = version + 1, updated_at = now()
                 WHERE id = $1",
            )
            .bind(id)
            .bind(&name)
            .bind(input.start_date)
            .bind(input.end_date)
            .execute(&mut *connection)
            .await?;
            Ok(one(connection, id).await?)
        })
        .await
    }

    /// Put a task in an open cycle. Repeating it changes nothing.
    pub async fn add_cycle_task(&self, user_id: &str, id: Uuid, task_id: Uuid) -> Result<Cycle> {
        self.mutate(MutationActor::Person(user_id), async move |connection| {
            let (workspace_id, team_id, actor, lock) = open_cycle(connection, user_id, id).await?;
            if lock.closed {
                return Err(CoreError::Conflict.into());
            }
            editable_task(connection, workspace_id, team_id, task_id, &actor).await?;
            let elsewhere: bool = sqlx::query_scalar(
                "SELECT EXISTS (
                     SELECT 1 FROM cycle_tasks JOIN cycles ON cycles.id = cycle_tasks.cycle_id
                     WHERE cycle_tasks.task_id = $1 AND cycles.team_id = $2
                       AND cycles.closed_at IS NULL AND cycles.id <> $3)",
            )
            .bind(task_id)
            .bind(team_id)
            .bind(id)
            .fetch_one(&mut *connection)
            .await?;
            if elsewhere {
                return Err(CoreError::Conflict.into());
            }
            sqlx::query(
                "INSERT INTO cycle_tasks (workspace_id, cycle_id, task_id) VALUES ($1, $2, $3)
                 ON CONFLICT (cycle_id, task_id) DO NOTHING",
            )
            .bind(workspace_id)
            .bind(id)
            .bind(task_id)
            .execute(&mut *connection)
            .await?;
            Ok(one(connection, id).await?)
        })
        .await
    }

    /// Take a task out of an open cycle. A closed cycle keeps its tasks.
    pub async fn remove_cycle_task(&self, user_id: &str, id: Uuid, task_id: Uuid) -> Result<Cycle> {
        self.mutate(MutationActor::Person(user_id), async move |connection| {
            let (workspace_id, team_id, actor, lock) = open_cycle(connection, user_id, id).await?;
            if lock.closed {
                return Err(CoreError::Conflict.into());
            }
            let linked: bool = sqlx::query_scalar(
                "SELECT EXISTS (SELECT 1 FROM cycle_tasks WHERE cycle_id = $1 AND task_id = $2)",
            )
            .bind(id)
            .bind(task_id)
            .fetch_one(&mut *connection)
            .await?;
            if linked {
                editable_task(connection, workspace_id, team_id, task_id, &actor)
                    .await
                    .or_else(|error| match error {
                        // A task whose project left the team can still be taken out.
                        MutationError::Domain(CoreError::InvalidInput) => Ok(()),
                        other => Err(other),
                    })?;
                sqlx::query("DELETE FROM cycle_tasks WHERE cycle_id = $1 AND task_id = $2")
                    .bind(id)
                    .bind(task_id)
                    .execute(&mut *connection)
                    .await?;
            }
            Ok(one(connection, id).await?)
        })
        .await
    }

    /// Close a cycle and copy its unfinished tasks to the next cycle of the
    /// team, all or nothing. Repeating the same close changes nothing.
    pub async fn close_cycle(&self, user_id: &str, id: Uuid, input: CycleClose) -> Result<Cycle> {
        self.mutate(MutationActor::Person(user_id), async move |connection| {
            let (workspace_id, team_id, actor, lock) = open_cycle(connection, user_id, id).await?;
            if lock.closed {
                return if lock.carried_to_id == input.next_cycle_id {
                    Ok(one(connection, id).await?)
                } else {
                    Err(CoreError::Conflict.into())
                };
            }
            if lock.version != input.version {
                return Err(CoreError::Conflict.into());
            }
            if let Some(next) = input.next_cycle_id {
                let fits: bool = sqlx::query_scalar(
                    "SELECT EXISTS (SELECT 1 FROM cycles
                                    WHERE id = $1 AND team_id = $2 AND closed_at IS NULL
                                      AND id <> $3)",
                )
                .bind(next)
                .bind(team_id)
                .bind(id)
                .fetch_one(&mut *connection)
                .await?;
                if !fits {
                    return Err(CoreError::InvalidInput.into());
                }
            }
            let unfinished = sqlx::query_as::<_, TaskRow>(&format!(
                "{TASKS} WHERE cycle_tasks.cycle_id = $1 AND tasks.status <> 'done'
                 ORDER BY tasks.number FOR UPDATE OF tasks"
            ))
            .bind(id)
            .fetch_all(&mut *connection)
            .await?;
            if !unfinished.is_empty() {
                let Some(next) = input.next_cycle_id else {
                    return Err(CoreError::InvalidInput.into());
                };
                if unfinished.iter().any(|task| {
                    !can(
                        Some(&actor),
                        Action::TaskEdit,
                        &task_resource(workspace_id, task),
                    )
                }) {
                    return Err(CoreError::Forbidden.into());
                }
                let ids: Vec<Uuid> = unfinished.iter().map(|task| task.id).collect();
                sqlx::query(
                    "INSERT INTO cycle_tasks (workspace_id, cycle_id, task_id)
                     SELECT $1, $2, task FROM unnest($3::uuid[]) AS moved(task)
                     ON CONFLICT (cycle_id, task_id) DO NOTHING",
                )
                .bind(workspace_id)
                .bind(next)
                .bind(&ids)
                .execute(&mut *connection)
                .await?;
            }
            sqlx::query(
                "UPDATE cycles SET closed_at = now(), carried_to_id = $2,
                        version = version + 1, updated_at = now()
                 WHERE id = $1",
            )
            .bind(id)
            .bind(input.next_cycle_id)
            .execute(&mut *connection)
            .await?;
            Ok(one(connection, id).await?)
        })
        .await
    }
}
