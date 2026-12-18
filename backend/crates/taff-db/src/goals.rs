//! Goals (plan 0005 W3, spec work-structure.md WS-5). A goal measures one
//! number from a starting value toward a target, and names the collections
//! and projects it advances. It hides nothing and grants nothing.
//!
//! `goal:read` is `collection:read`: anyone in the organization but a guest,
//! and its agents. `goal:manage` is the goal's current owner while the owner
//! is a person who is not a guest, or a human admin. Anyone who reads creates
//! a goal and owns it; only an admin hands a goal to another owner. Every
//! check reads the person's current role in the same transaction.
use crate::{
    Db, MutationActor, MutationError,
    agent_access::require_current_agent_reader,
    collections::{admin, reads, require_lead},
    task_criteria::person,
    write::database_error,
};
use chrono::{DateTime, Utc};
use sqlx::{PgConnection, types::Json};
use taff_contract::{
    Goal, GoalEdit, GoalInput, GoalLink, GoalLinkInput, GoalUpdate, GoalUpdateInput,
};
use taff_domain::{CoreError, ResolvedAgent, Result};
use uuid::Uuid;

const MAX_GOALS: i64 = 500;
const MAX_LINKS: i64 = 50;
const MAX_UPDATES: i64 = 100;
/// Values stay within what a person types and a double keeps exactly enough.
const MAX_VALUE: f64 = 1e12;

#[derive(sqlx::FromRow)]
struct Row {
    id: Uuid,
    workspace_id: Uuid,
    owner_member_id: Option<Uuid>,
    name: String,
    unit: String,
    start_value: f64,
    target_value: f64,
    current_value: f64,
    measured_at: Option<DateTime<Utc>>,
    version: i32,
    archived_at: Option<DateTime<Utc>>,
    links: Json<Vec<GoalLink>>,
    updated_at: DateTime<Utc>,
}

#[derive(sqlx::FromRow)]
struct UpdateRow {
    id: Uuid,
    goal_id: Uuid,
    member_id: Option<Uuid>,
    value: f64,
    note: String,
    created_at: DateTime<Utc>,
}

impl From<Row> for Goal {
    fn from(row: Row) -> Self {
        Self {
            id: row.id,
            workspace_id: row.workspace_id,
            owner_member_id: row.owner_member_id,
            name: row.name,
            unit: row.unit,
            start_value: row.start_value,
            target_value: row.target_value,
            current_value: row.current_value,
            measured_at: row.measured_at,
            version: row.version,
            archived_at: row.archived_at,
            links: row.links.0,
            updated_at: row.updated_at,
        }
    }
}

/// Goals of one organization with their current value and their links to
/// collections and projects that are not archived. `goal` narrows to one;
/// `archived` includes archived goals.
async fn select(
    connection: &mut PgConnection,
    workspace_id: Uuid,
    goal: Option<Uuid>,
    archived: bool,
) -> Result<Vec<Goal>> {
    let rows: Vec<Row> = sqlx::query_as(
        "SELECT goals.id, goals.workspace_id, goals.owner_member_id, goals.name, goals.unit,
                goals.start_value, goals.target_value,
                coalesce(latest.value, goals.start_value) AS current_value,
                latest.created_at AS measured_at,
                goals.version, goals.archived_at, goals.updated_at,
                coalesce((
                    SELECT json_agg(json_build_object(
                               'id', goal_links.id,
                               'collectionId', goal_links.collection_id,
                               'projectId', goal_links.project_id,
                               'name', coalesce(collections.name, projects.name))
                           ORDER BY goal_links.created_at, goal_links.id)
                    FROM goal_links
                    LEFT JOIN collections ON collections.workspace_id = $1
                                         AND collections.id = goal_links.collection_id
                    LEFT JOIN projects ON projects.workspace_id = $1
                                      AND projects.id = goal_links.project_id
                    WHERE goal_links.workspace_id = $1 AND goal_links.goal_id = goals.id
                      AND (collections.archived_at IS NULL AND goal_links.collection_id IS NOT NULL
                           OR projects.archived = false)
                ), '[]'::json) AS links
         FROM goals
         LEFT JOIN LATERAL (
             SELECT goal_updates.value, goal_updates.created_at FROM goal_updates
             WHERE goal_updates.goal_id = goals.id
             ORDER BY goal_updates.created_at DESC, goal_updates.id DESC
             LIMIT 1
         ) latest ON true
         WHERE goals.workspace_id = $1 AND ($2::uuid IS NULL OR goals.id = $2)
           AND ($3 OR goals.archived_at IS NULL)
         ORDER BY lower(goals.name), goals.id
         LIMIT $4",
    )
    .bind(workspace_id)
    .bind(goal)
    .bind(archived)
    .bind(MAX_GOALS)
    .fetch_all(connection)
    .await
    .map_err(database_error)?;
    Ok(rows.into_iter().map(Goal::from).collect())
}

async fn one(connection: &mut PgConnection, workspace_id: Uuid, id: Uuid) -> Result<Goal> {
    select(connection, workspace_id, Some(id), true)
        .await?
        .pop()
        .ok_or(CoreError::NotFound)
}

/// Trimmed as JavaScript `trim()` trims, then 1..=`max` characters (0 allowed when `empty`).
fn text(value: &str, max: usize, empty: bool) -> Result<String> {
    let value =
        value.trim_matches(|c: char| c == '\u{feff}' || (c.is_whitespace() && c != '\u{0085}'));
    if (!empty && value.is_empty()) || value.chars().count() > max || value.contains('\0') {
        Err(CoreError::InvalidInput)
    } else {
        Ok(value.to_owned())
    }
}

fn value(value: f64) -> Result<f64> {
    if value.is_finite() && value.abs() <= MAX_VALUE {
        Ok(value)
    } else {
        Err(CoreError::InvalidInput)
    }
}

/// The start and the target must differ, or progress has no direction.
fn measure(start: f64, target: f64) -> Result<(f64, f64)> {
    let (start, target) = (value(start)?, value(target)?);
    if start == target {
        Err(CoreError::InvalidInput)
    } else {
        Ok((start, target))
    }
}

struct Locked {
    workspace_id: Uuid,
    member: Uuid,
    is_admin: bool,
    owner: Option<Uuid>,
    archived: bool,
    version: i32,
}

/// The goal row, locked for a write, and the person writing, who must manage it.
async fn managed(connection: &mut PgConnection, user_id: &str, id: Uuid) -> Result<Locked> {
    let row: Option<(Uuid, Option<Uuid>, bool, i32)> = sqlx::query_as(
        "SELECT workspace_id, owner_member_id, archived_at IS NOT NULL, version
         FROM goals WHERE id = $1 FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut *connection)
    .await
    .map_err(database_error)?;
    let (workspace_id, owner, archived, version) = row.ok_or(CoreError::NotFound)?;
    let (member, actor) = person(connection, user_id, workspace_id).await?;
    if !reads(&actor, workspace_id) {
        return Err(CoreError::NotFound);
    }
    let is_admin = admin(&actor, workspace_id);
    if !is_admin && owner != Some(member) {
        return Err(CoreError::Forbidden);
    }
    Ok(Locked {
        workspace_id,
        member,
        is_admin,
        owner,
        archived,
        version,
    })
}

/// Links and updates go to active goals only.
fn require_active(locked: &Locked) -> Result<()> {
    if locked.archived {
        Err(CoreError::Conflict)
    } else {
        Ok(())
    }
}

async fn touch(connection: &mut PgConnection, id: Uuid) -> std::result::Result<(), MutationError> {
    sqlx::query("UPDATE goals SET version = version + 1, updated_at = now() WHERE id = $1")
        .bind(id)
        .execute(connection)
        .await?;
    Ok(())
}

/// The goal's workspace, for a reader who is not a guest; otherwise it does not exist.
async fn readable(connection: &mut PgConnection, user_id: &str, id: Uuid) -> Result<Uuid> {
    let workspace_id: Uuid = sqlx::query_scalar("SELECT workspace_id FROM goals WHERE id = $1")
        .bind(id)
        .fetch_optional(&mut *connection)
        .await
        .map_err(database_error)?
        .ok_or(CoreError::NotFound)?;
    let (_, actor) = person(connection, user_id, workspace_id).await?;
    if !reads(&actor, workspace_id) {
        return Err(CoreError::NotFound);
    }
    Ok(workspace_id)
}

impl Db {
    /// The organization's active goals, for anyone but a guest.
    pub async fn goals(&self, user_id: &str, workspace_id: Uuid) -> Result<Vec<Goal>> {
        let mut transaction = self.begin().await?;
        let (_, actor) = person(&mut transaction, user_id, workspace_id).await?;
        if !reads(&actor, workspace_id) {
            return Err(CoreError::Forbidden);
        }
        let rows = select(&mut transaction, workspace_id, None, false).await?;
        transaction.commit().await.map_err(database_error)?;
        Ok(rows)
    }

    /// One goal, archived or not. Outside its organization it does not exist.
    pub async fn goal(&self, user_id: &str, id: Uuid) -> Result<Goal> {
        let mut transaction = self.begin().await?;
        let workspace_id = readable(&mut transaction, user_id, id).await?;
        let goal = one(&mut transaction, workspace_id, id).await?;
        transaction.commit().await.map_err(database_error)?;
        Ok(goal)
    }

    /// The newest measurements of one goal, newest first.
    pub async fn goal_updates(&self, user_id: &str, id: Uuid) -> Result<Vec<GoalUpdate>> {
        let mut transaction = self.begin().await?;
        let workspace_id = readable(&mut transaction, user_id, id).await?;
        let rows: Vec<UpdateRow> = sqlx::query_as(
            "SELECT id, goal_id, member_id, value, note, created_at FROM goal_updates
             WHERE workspace_id = $1 AND goal_id = $2
             ORDER BY created_at DESC, id DESC LIMIT $3",
        )
        .bind(workspace_id)
        .bind(id)
        .bind(MAX_UPDATES)
        .fetch_all(&mut *transaction)
        .await
        .map_err(database_error)?;
        transaction.commit().await.map_err(database_error)?;
        Ok(rows
            .into_iter()
            .map(|row| GoalUpdate {
                id: row.id,
                goal_id: row.goal_id,
                member_id: row.member_id,
                value: row.value,
                note: row.note,
                created_at: row.created_at,
            })
            .collect())
    }

    /// The calling agent's organization's active goals (the `goals.list` read tool).
    pub async fn agent_goals(&self, agent: &ResolvedAgent) -> Result<Vec<Goal>> {
        let mut transaction = self.read_snapshot().await?;
        let actor = require_current_agent_reader(&mut transaction, agent).await?;
        let workspace_id =
            Uuid::parse_str(&actor.workspace_id).map_err(|_| CoreError::Forbidden)?;
        if !reads(&actor, workspace_id) {
            return Err(CoreError::Forbidden);
        }
        let rows = select(&mut transaction, workspace_id, None, false).await?;
        transaction.commit().await.map_err(database_error)?;
        Ok(rows)
    }

    /// Anyone in the organization but a guest creates a goal and owns it.
    pub async fn create_goal(&self, user_id: &str, input: GoalInput) -> Result<Goal> {
        let name = text(&input.name, 120, false)?;
        let unit = text(&input.unit, 24, true)?;
        let (start, target) = measure(input.start_value, input.target_value)?;
        self.mutate(MutationActor::Person(user_id), async move |connection| {
            let workspace_id = input.workspace_id;
            let (member, actor) = person(connection, user_id, workspace_id).await?;
            if !reads(&actor, workspace_id) {
                return Err(CoreError::Forbidden.into());
            }
            let id: Uuid = sqlx::query_scalar(
                "INSERT INTO goals (workspace_id, owner_member_id, name, unit, start_value, target_value)
                 VALUES ($1, $2, $3, $4, $5, $6) RETURNING id",
            )
            .bind(workspace_id)
            .bind(member)
            .bind(&name)
            .bind(&unit)
            .bind(start)
            .bind(target)
            .fetch_one(&mut *connection)
            .await?;
            Ok(one(connection, workspace_id, id).await?)
        })
        .await
    }

    /// The owner or an admin renames, re-measures, archives or restores; only
    /// an admin hands the goal to another owner.
    pub async fn edit_goal(&self, user_id: &str, id: Uuid, input: GoalEdit) -> Result<Goal> {
        let name = text(&input.name, 120, false)?;
        let unit = text(&input.unit, 24, true)?;
        let (start, target) = measure(input.start_value, input.target_value)?;
        self.mutate(MutationActor::Person(user_id), async move |connection| {
            let locked = managed(connection, user_id, id).await?;
            if locked.version != input.version {
                return Err(CoreError::Conflict.into());
            }
            if input.owner_member_id != locked.owner {
                if !locked.is_admin {
                    return Err(CoreError::Forbidden.into());
                }
                match input.owner_member_id {
                    Some(owner) => require_lead(connection, locked.workspace_id, owner).await?,
                    None => return Err(CoreError::InvalidInput.into()),
                }
            }
            sqlx::query(
                "UPDATE goals SET name = $2, unit = $3, start_value = $4, target_value = $5,
                        owner_member_id = $6,
                        archived_at = CASE WHEN NOT $7 THEN NULL ELSE coalesce(archived_at, now()) END,
                        version = version + 1, updated_at = now()
                 WHERE id = $1",
            )
            .bind(id)
            .bind(&name)
            .bind(&unit)
            .bind(start)
            .bind(target)
            .bind(input.owner_member_id)
            .bind(input.archived)
            .execute(&mut *connection)
            .await?;
            Ok(one(connection, locked.workspace_id, id).await?)
        })
        .await
    }

    /// Link an active collection or a project that is not archived; linking twice changes nothing.
    pub async fn add_goal_link(
        &self,
        user_id: &str,
        id: Uuid,
        input: GoalLinkInput,
    ) -> Result<Goal> {
        if input.collection_id.is_some() == input.project_id.is_some() {
            return Err(CoreError::InvalidInput);
        }
        self.mutate(MutationActor::Person(user_id), async move |connection| {
            let locked = managed(connection, user_id, id).await?;
            require_active(&locked)?;
            let workspace_id = locked.workspace_id;
            let found: bool = sqlx::query_scalar(
                "SELECT CASE WHEN $2::uuid IS NOT NULL THEN EXISTS (
                            SELECT 1 FROM collections
                            WHERE workspace_id = $1 AND id = $2 AND archived_at IS NULL)
                        ELSE EXISTS (
                            SELECT 1 FROM projects
                            WHERE workspace_id = $1 AND id = $3 AND archived = false) END",
            )
            .bind(workspace_id)
            .bind(input.collection_id)
            .bind(input.project_id)
            .fetch_one(&mut *connection)
            .await?;
            if !found {
                return Err(CoreError::InvalidInput.into());
            }
            let (linked, count): (bool, i64) = sqlx::query_as(
                "SELECT bool_or(collection_id IS NOT DISTINCT FROM $2 AND project_id IS NOT DISTINCT FROM $3)
                            IS TRUE,
                        count(*)
                 FROM goal_links WHERE goal_id = $1",
            )
            .bind(id)
            .bind(input.collection_id)
            .bind(input.project_id)
            .fetch_one(&mut *connection)
            .await?;
            if !linked {
                if count >= MAX_LINKS {
                    return Err(CoreError::Conflict.into());
                }
                sqlx::query(
                    "INSERT INTO goal_links (workspace_id, goal_id, collection_id, project_id)
                     VALUES ($1, $2, $3, $4)",
                )
                .bind(workspace_id)
                .bind(id)
                .bind(input.collection_id)
                .bind(input.project_id)
                .execute(&mut *connection)
                .await?;
                touch(connection, id).await?;
            }
            Ok(one(connection, workspace_id, id).await?)
        })
        .await
    }

    /// Remove one link; a link that is not there is left as it is.
    pub async fn remove_goal_link(&self, user_id: &str, id: Uuid, link: Uuid) -> Result<Goal> {
        self.mutate(MutationActor::Person(user_id), async move |connection| {
            let locked = managed(connection, user_id, id).await?;
            let removed = sqlx::query("DELETE FROM goal_links WHERE goal_id = $1 AND id = $2")
                .bind(id)
                .bind(link)
                .execute(&mut *connection)
                .await?
                .rows_affected();
            if removed > 0 {
                touch(connection, id).await?;
            }
            Ok(one(connection, locked.workspace_id, id).await?)
        })
        .await
    }

    /// The owner or an admin records a new current value.
    pub async fn add_goal_update(
        &self,
        user_id: &str,
        id: Uuid,
        input: GoalUpdateInput,
    ) -> Result<Goal> {
        let measured = value(input.value)?;
        let note = text(&input.note, 280, true)?;
        self.mutate(MutationActor::Person(user_id), async move |connection| {
            let locked = managed(connection, user_id, id).await?;
            require_active(&locked)?;
            sqlx::query(
                "INSERT INTO goal_updates (workspace_id, goal_id, member_id, value, note)
                 VALUES ($1, $2, $3, $4, $5)",
            )
            .bind(locked.workspace_id)
            .bind(id)
            .bind(locked.member)
            .bind(measured)
            .bind(&note)
            .execute(&mut *connection)
            .await?;
            touch(connection, id).await?;
            Ok(one(connection, locked.workspace_id, id).await?)
        })
        .await
    }
}
