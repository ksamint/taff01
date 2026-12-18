//! Named states (plan 0005 E2, spec workflow.md WF-2): ordered labels inside
//! the four fixed task statuses, kept for one team or for one project.
//!
//! `workflow_state:manage` is a human admin, or the current lead of the team
//! (for a team's states) or of the project's team (for a project's states).
//! `workflow_state:read` is `collection:read`: anyone in the organization but
//! a guest. `workflow_state:set` is `task:edit`. A label never moves a task
//! between statuses: a task shows its state only while the state is active,
//! sits in the task's current status and still applies to its project.
use crate::{
    Db, MutationActor, MutationError,
    agent_access::require_current_agent_reader,
    collections::{admin, reads},
    project_health::require_agent_project,
    task_criteria::person,
    write::database_error,
};
use chrono::{DateTime, Utc};
use sqlx::PgConnection;
use taff_contract::{
    ScopeStates, StateCategory, TaskState, WorkflowState, WorkflowStateEdit, WorkflowStateInput,
};
use taff_domain::{Action, Actor, CoreError, ResolvedAgent, Resource, Result, can};
use uuid::Uuid;

/// States one scope may keep in one status, archived ones included.
const MAX_PER_CATEGORY: i64 = 30;
const MAX_LIST: i64 = 200;

#[derive(sqlx::FromRow)]
struct StateRow {
    id: Uuid,
    workspace_id: Uuid,
    team_id: Option<Uuid>,
    project_id: Option<Uuid>,
    category: String,
    name: String,
    position: i32,
    version: i32,
    archived_at: Option<DateTime<Utc>>,
    updated_at: DateTime<Utc>,
}

impl TryFrom<StateRow> for WorkflowState {
    type Error = CoreError;

    fn try_from(row: StateRow) -> Result<Self> {
        Ok(Self {
            id: row.id,
            workspace_id: row.workspace_id,
            team_id: row.team_id,
            project_id: row.project_id,
            category: StateCategory::parse(&row.category)
                .ok_or_else(|| CoreError::Other(anyhow::anyhow!("invalid state category")))?,
            name: row.name,
            position: row.position,
            version: row.version,
            archived_at: row.archived_at,
            updated_at: row.updated_at,
        })
    }
}

const COLUMNS: &str = "id, workspace_id, team_id, project_id, category::text AS category, name, \
                       position, version, archived_at, updated_at";

fn states(rows: Vec<StateRow>) -> Result<Vec<WorkflowState>> {
    rows.into_iter().map(WorkflowState::try_from).collect()
}

/// A team or a project that keeps states.
#[derive(Clone, Copy)]
enum Scope {
    Team(Uuid),
    Project(Uuid),
}

impl Scope {
    fn from_ids(team_id: Option<Uuid>, project_id: Option<Uuid>) -> Result<Self> {
        match (team_id, project_id) {
            (Some(id), None) => Ok(Self::Team(id)),
            (None, Some(id)) => Ok(Self::Project(id)),
            _ => Err(CoreError::InvalidInput),
        }
    }

    fn column(self) -> &'static str {
        match self {
            Self::Team(_) => "team_id",
            Self::Project(_) => "project_id",
        }
    }

    fn id(self) -> Uuid {
        match self {
            Self::Team(id) | Self::Project(id) => id,
        }
    }
}

/// Where a scope lives and who leads it. For a project, `team_id` is its
/// active team, whose states apply to it too.
struct ScopeInfo {
    workspace_id: Uuid,
    team_id: Option<Uuid>,
    lead_member_id: Option<Uuid>,
    archived: bool,
}

async fn scope_info(connection: &mut PgConnection, scope: Scope) -> Result<ScopeInfo> {
    let row: Option<(Uuid, Option<Uuid>, Option<Uuid>, bool)> = match scope {
        Scope::Team(_) => sqlx::query_as(
            "SELECT workspace_id, id, lead_member_id, archived_at IS NOT NULL
             FROM teams WHERE id = $1 FOR SHARE",
        ),
        Scope::Project(_) => sqlx::query_as(
            "SELECT projects.workspace_id, teams.id, teams.lead_member_id, projects.archived
             FROM projects
             LEFT JOIN project_teams ON project_teams.project_id = projects.id
             LEFT JOIN teams ON teams.id = project_teams.team_id AND teams.archived_at IS NULL
             WHERE projects.id = $1 FOR SHARE OF projects",
        ),
    }
    .bind(scope.id())
    .fetch_optional(connection)
    .await
    .map_err(database_error)?;
    let (workspace_id, team_id, lead_member_id, archived) = row.ok_or(CoreError::NotFound)?;
    Ok(ScopeInfo {
        workspace_id,
        team_id,
        lead_member_id,
        archived,
    })
}

/// A person of the scope's organization who may read states; anyone else is
/// told the scope does not exist.
async fn reader(
    connection: &mut PgConnection,
    user_id: &str,
    workspace_id: Uuid,
) -> Result<(Uuid, Actor)> {
    let (member_id, actor) = person(connection, user_id, workspace_id)
        .await
        .map_err(|_| CoreError::NotFound)?;
    if reads(&actor, workspace_id) {
        Ok((member_id, actor))
    } else {
        Err(CoreError::NotFound)
    }
}

/// `workflow_state:manage`: a human admin, or the lead of the team that holds
/// the states or that the project belongs to.
fn manages(actor: &Actor, member_id: Uuid, info: &ScopeInfo) -> bool {
    admin(actor, info.workspace_id) || info.lead_member_id == Some(member_id)
}

async fn scope_states(
    connection: &mut PgConnection,
    scope: Scope,
    info: &ScopeInfo,
) -> Result<(Vec<WorkflowState>, Vec<WorkflowState>)> {
    let own: Vec<StateRow> = sqlx::query_as(&format!(
        "SELECT {COLUMNS} FROM workflow_states
         WHERE workspace_id = $1 AND {} = $2
         ORDER BY archived_at IS NOT NULL, workflow_states.category, position, id LIMIT $3",
        scope.column()
    ))
    .bind(info.workspace_id)
    .bind(scope.id())
    .bind(MAX_LIST)
    .fetch_all(&mut *connection)
    .await
    .map_err(database_error)?;
    let inherited: Vec<StateRow> = match (scope, info.team_id) {
        (Scope::Project(_), Some(team_id)) => sqlx::query_as(&format!(
            "SELECT {COLUMNS} FROM workflow_states
             WHERE workspace_id = $1 AND team_id = $2 AND archived_at IS NULL
             ORDER BY workflow_states.category, position, id LIMIT $3"
        ))
        .bind(info.workspace_id)
        .bind(team_id)
        .bind(MAX_LIST)
        .fetch_all(connection)
        .await
        .map_err(database_error)?,
        _ => Vec::new(),
    };
    Ok((states(own)?, states(inherited)?))
}

/// Active states that apply to a project, its team's first; one status only
/// when `category` is given.
async fn project_states(
    connection: &mut PgConnection,
    workspace_id: Uuid,
    project_id: Uuid,
    category: Option<&str>,
) -> Result<Vec<WorkflowState>> {
    let rows: Vec<StateRow> = sqlx::query_as(&format!(
        "SELECT {COLUMNS} FROM workflow_states
         WHERE workspace_id = $1 AND archived_at IS NULL
           AND ($3::text IS NULL OR category::text = $3)
           AND (project_id = $2 OR team_id = (
                SELECT teams.id FROM project_teams
                JOIN teams ON teams.id = project_teams.team_id AND teams.archived_at IS NULL
                WHERE project_teams.project_id = $2))
         ORDER BY workflow_states.category, team_id IS NULL, position, id LIMIT $4"
    ))
    .bind(workspace_id)
    .bind(project_id)
    .bind(category)
    .bind(MAX_LIST)
    .fetch_all(connection)
    .await
    .map_err(database_error)?;
    states(rows)
}

async fn one(connection: &mut PgConnection, id: Uuid, lock: &str) -> Result<WorkflowState> {
    let row: Option<StateRow> = sqlx::query_as(&format!(
        "SELECT {COLUMNS} FROM workflow_states WHERE id = $1 {lock}"
    ))
    .bind(id)
    .fetch_optional(connection)
    .await
    .map_err(database_error)?;
    WorkflowState::try_from(row.ok_or(CoreError::NotFound)?)
}

/// Trimmed as JavaScript `trim()` trims, then 1 to 40 characters.
fn name(value: &str) -> Result<String> {
    let value =
        value.trim_matches(|c: char| c == '\u{feff}' || (c.is_whitespace() && c != '\u{0085}'));
    if value.is_empty() || value.chars().count() > 40 || value.contains('\0') {
        Err(CoreError::InvalidInput)
    } else {
        Ok(value.to_owned())
    }
}

/// States of one scope are written under this lock, so that two active states
/// of one status never share a name and positions stay in order.
async fn lock_scope(
    connection: &mut PgConnection,
    scope: Scope,
    category: StateCategory,
    name: Option<(&str, Option<Uuid>)>,
) -> std::result::Result<(), MutationError> {
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended('taff:states:' || $1::text, 0))")
        .bind(scope.id())
        .execute(&mut *connection)
        .await?;
    let Some((name, except)) = name else {
        return Ok(());
    };
    let taken: bool = sqlx::query_scalar(&format!(
        "SELECT EXISTS (SELECT 1 FROM workflow_states
                        WHERE {} = $1 AND category::text = $2 AND archived_at IS NULL
                          AND lower(name) = lower($3) AND id IS DISTINCT FROM $4)",
        scope.column()
    ))
    .bind(scope.id())
    .bind(category.as_str())
    .bind(name)
    .bind(except)
    .fetch_one(connection)
    .await?;
    if taken {
        Err(CoreError::Conflict.into())
    } else {
        Ok(())
    }
}

/// The task a named state is read or set on.
#[derive(sqlx::FromRow)]
struct TaskRow {
    id: Uuid,
    workspace_id: Uuid,
    owner_id: Uuid,
    worker_id: Option<Uuid>,
    project_id: Option<Uuid>,
    status: String,
}

impl TaskRow {
    fn resource(&self) -> Resource {
        Resource {
            workspace_id: Some(self.workspace_id.to_string()),
            task_id: Some(self.id.to_string()),
            owner_id: Some(self.owner_id.to_string()),
            worker_id: self.worker_id.map(|id| id.to_string()),
            ..Resource::default()
        }
    }
}

/// The task, shared-locked against a status change while its state is written.
async fn task(connection: &mut PgConnection, id: Uuid, lock: bool) -> Result<TaskRow> {
    let row: Option<TaskRow> = sqlx::query_as(&format!(
        "SELECT id, workspace_id, owner_id, worker_id, project_id, status::text AS status
         FROM tasks WHERE id = $1 AND archived_at IS NULL {}",
        if lock { "FOR SHARE" } else { "" }
    ))
    .bind(id)
    .fetch_optional(connection)
    .await
    .map_err(database_error)?;
    row.ok_or(CoreError::NotFound)
}

async fn task_state(
    connection: &mut PgConnection,
    task: &TaskRow,
    can_set: bool,
) -> Result<TaskState> {
    let category = StateCategory::parse(&task.status)
        .ok_or_else(|| CoreError::Other(anyhow::anyhow!("invalid task status")))?;
    let states = match task.project_id {
        Some(project_id) => {
            project_states(
                connection,
                task.workspace_id,
                project_id,
                Some(category.as_str()),
            )
            .await?
        }
        None => Vec::new(),
    };
    let stored: Option<Uuid> =
        sqlx::query_scalar("SELECT state_id FROM task_states WHERE task_id = $1")
            .bind(task.id)
            .fetch_optional(connection)
            .await
            .map_err(database_error)?;
    let state_id = stored.filter(|id| states.iter().any(|state| state.id == *id));
    Ok(TaskState {
        task_id: task.id,
        category,
        state_id,
        states,
        can_set,
    })
}

/// A person who may edit the task; a guest or a person of another
/// organization is told the task does not exist.
async fn task_editor(connection: &mut PgConnection, user_id: &str, task: &TaskRow) -> Result<()> {
    let (_, actor) = reader(connection, user_id, task.workspace_id).await?;
    if can(Some(&actor), Action::TaskEdit, &task.resource()) {
        Ok(())
    } else {
        Err(CoreError::Forbidden)
    }
}

impl Db {
    /// The states of one team or project, for anyone in its organization but a guest.
    pub async fn scope_states(
        &self,
        user_id: &str,
        team_id: Option<Uuid>,
        project_id: Option<Uuid>,
    ) -> Result<ScopeStates> {
        let scope = Scope::from_ids(team_id, project_id)?;
        let mut transaction = self.begin().await?;
        let info = scope_info(&mut transaction, scope).await?;
        let (member_id, actor) = reader(&mut transaction, user_id, info.workspace_id).await?;
        let (states, inherited) = scope_states(&mut transaction, scope, &info).await?;
        transaction.commit().await.map_err(database_error)?;
        Ok(ScopeStates {
            states,
            inherited,
            can_manage: !info.archived && manages(&actor, member_id, &info),
        })
    }

    /// One state. Outside its organization, or for a guest, it does not exist.
    pub async fn workflow_state(&self, user_id: &str, id: Uuid) -> Result<WorkflowState> {
        let mut transaction = self.begin().await?;
        let state = one(&mut transaction, id, "").await?;
        reader(&mut transaction, user_id, state.workspace_id).await?;
        transaction.commit().await.map_err(database_error)?;
        Ok(state)
    }

    /// The active states that apply to a project, for an agent of its
    /// organization (`projects.states.list`).
    pub async fn agent_project_states(
        &self,
        agent: &ResolvedAgent,
        project_id: Uuid,
    ) -> Result<Vec<WorkflowState>> {
        let mut transaction = self.read_snapshot().await?;
        let actor = require_current_agent_reader(&mut transaction, agent).await?;
        let workspace_id = require_agent_project(&mut transaction, &actor, project_id).await?;
        let states = project_states(&mut transaction, workspace_id, project_id, None).await?;
        transaction.commit().await.map_err(database_error)?;
        Ok(states)
    }

    /// An admin or the team's lead adds a state at the end of its status.
    pub async fn create_workflow_state(
        &self,
        user_id: &str,
        input: WorkflowStateInput,
    ) -> Result<WorkflowState> {
        let scope = Scope::from_ids(input.team_id, input.project_id)?;
        let name = name(&input.name)?;
        self.mutate(MutationActor::Person(user_id), async move |connection| {
            let info = scope_info(connection, scope).await?;
            let (member_id, actor) = reader(connection, user_id, info.workspace_id).await?;
            if !manages(&actor, member_id, &info) {
                return Err(CoreError::Forbidden.into());
            }
            if info.archived {
                return Err(CoreError::Conflict.into());
            }
            lock_scope(connection, scope, input.category, Some((&name, None))).await?;
            let count: i64 = sqlx::query_scalar(&format!(
                "SELECT count(*) FROM workflow_states WHERE {} = $1 AND category::text = $2",
                scope.column()
            ))
            .bind(scope.id())
            .bind(input.category.as_str())
            .fetch_one(&mut *connection)
            .await?;
            if count >= MAX_PER_CATEGORY {
                return Err(CoreError::InvalidInput.into());
            }
            let (team, project) = match scope {
                Scope::Team(id) => (Some(id), None),
                Scope::Project(id) => (None, Some(id)),
            };
            let id: Uuid = sqlx::query_scalar(
                "INSERT INTO workflow_states (workspace_id, team_id, project_id, category, name, position)
                 VALUES ($1, $2, $3, $4::text::task_status, $5, $6) RETURNING id",
            )
            .bind(info.workspace_id)
            .bind(team)
            .bind(project)
            .bind(input.category.as_str())
            .bind(&name)
            .bind(i32::try_from(count).map_err(|_| CoreError::InvalidInput)?)
            .fetch_one(&mut *connection)
            .await?;
            Ok(one(connection, id, "").await?)
        })
        .await
    }

    /// An admin or the team's lead renames, moves, archives or restores a
    /// state. Its scope and its status never change.
    pub async fn edit_workflow_state(
        &self,
        user_id: &str,
        id: Uuid,
        input: WorkflowStateEdit,
    ) -> Result<WorkflowState> {
        let name = name(&input.name)?;
        self.mutate(MutationActor::Person(user_id), async move |connection| {
            let current = one(connection, id, "").await?;
            let scope = Scope::from_ids(current.team_id, current.project_id)?;
            let info = scope_info(connection, scope).await?;
            let (member_id, actor) = reader(connection, user_id, info.workspace_id).await?;
            if !manages(&actor, member_id, &info) {
                return Err(CoreError::Forbidden.into());
            }
            if info.archived {
                return Err(CoreError::Conflict.into());
            }
            let renamed = (!input.archived).then_some((name.as_str(), Some(id)));
            lock_scope(connection, scope, current.category, renamed).await?;
            let current = one(connection, id, "FOR UPDATE").await?;
            if current.version != input.version {
                return Err(CoreError::Conflict.into());
            }
            let mut order: Vec<Uuid> = sqlx::query_scalar(&format!(
                "SELECT id FROM workflow_states WHERE {} = $1 AND category::text = $2
                 ORDER BY position, id FOR UPDATE",
                scope.column()
            ))
            .bind(scope.id())
            .bind(current.category.as_str())
            .fetch_all(&mut *connection)
            .await?;
            order.retain(|other| *other != id);
            let at = usize::try_from(input.position)
                .map_err(|_| CoreError::InvalidInput)?
                .min(order.len());
            order.insert(at, id);
            let positions: Vec<i32> = (0..).take(order.len()).collect();
            sqlx::query(
                "UPDATE workflow_states SET position = moved.position,
                        version = version + 1, updated_at = now()
                 FROM unnest($1::uuid[], $2::int[]) AS moved(id, position)
                 WHERE workflow_states.id = moved.id AND workflow_states.id <> $3
                   AND workflow_states.position <> moved.position",
            )
            .bind(&order)
            .bind(&positions)
            .bind(id)
            .execute(&mut *connection)
            .await?;
            sqlx::query(
                "UPDATE workflow_states SET name = $2, position = $3,
                        archived_at = CASE WHEN NOT $4 THEN NULL ELSE coalesce(archived_at, now()) END,
                        version = version + 1, updated_at = now()
                 WHERE id = $1",
            )
            .bind(id)
            .bind(&name)
            .bind(i32::try_from(at).map_err(|_| CoreError::InvalidInput)?)
            .bind(input.archived)
            .execute(&mut *connection)
            .await?;
            Ok(one(connection, id, "").await?)
        })
        .await
    }

    /// The named state of a task and the states it may take now, for anyone
    /// in its organization but a guest.
    pub async fn task_state(&self, user_id: &str, task_id: Uuid) -> Result<TaskState> {
        let mut transaction = self.begin().await?;
        let task = task(&mut transaction, task_id, false).await?;
        let (_, actor) = reader(&mut transaction, user_id, task.workspace_id).await?;
        let can_set = can(Some(&actor), Action::TaskEdit, &task.resource());
        let state = task_state(&mut transaction, &task, can_set).await?;
        transaction.commit().await.map_err(database_error)?;
        Ok(state)
    }

    /// A person who may edit the task gives it an active state of its current
    /// status that applies to its project.
    pub async fn set_task_state(
        &self,
        user_id: &str,
        task_id: Uuid,
        state_id: Uuid,
    ) -> Result<TaskState> {
        self.mutate(MutationActor::Person(user_id), async move |connection| {
            let task = task(connection, task_id, true).await?;
            task_editor(connection, user_id, &task).await?;
            sqlx::query("SELECT 1 FROM workflow_states WHERE id = $1 FOR SHARE")
                .bind(state_id)
                .execute(&mut *connection)
                .await?;
            let view = task_state(connection, &task, true).await?;
            if !view.states.iter().any(|state| state.id == state_id) {
                return Err(CoreError::InvalidInput.into());
            }
            sqlx::query(
                "INSERT INTO task_states (task_id, workspace_id, state_id) VALUES ($1, $2, $3)
                 ON CONFLICT (task_id) DO UPDATE
                 SET state_id = excluded.state_id, version = task_states.version + 1,
                     updated_at = now()
                 WHERE task_states.state_id <> excluded.state_id",
            )
            .bind(task_id)
            .bind(task.workspace_id)
            .bind(state_id)
            .execute(&mut *connection)
            .await?;
            Ok(TaskState {
                state_id: Some(state_id),
                ..view
            })
        })
        .await
    }

    /// Clear a task's named state; clearing one that is not set changes nothing.
    pub async fn clear_task_state(&self, user_id: &str, task_id: Uuid) -> Result<()> {
        self.mutate(MutationActor::Person(user_id), async move |connection| {
            let task = task(connection, task_id, true).await?;
            task_editor(connection, user_id, &task).await?;
            sqlx::query("DELETE FROM task_states WHERE task_id = $1")
                .bind(task_id)
                .execute(&mut *connection)
                .await?;
            Ok(())
        })
        .await
    }
}
