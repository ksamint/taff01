//! Teams (plan 0005 W1, spec work-structure.md WS-3). A team groups members and
//! projects inside one organization. It hides nothing and changes no project or
//! task authority (plan 0005 rule 2).
//!
//! `team:read` is `workspace:read` for anyone but a guest; `team:manage` is
//! `workspace:manage`, so only a human admin of the organization writes. Both
//! are rechecked against the person's current role in every transaction.
use crate::{
    Db, MutationActor, MutationError, agent_access::require_current_agent_reader,
    task_criteria::person, write::database_error,
};
use chrono::{DateTime, Utc};
use sqlx::PgConnection;
use taff_contract::{Team, TeamEdit, TeamInput};
use taff_domain::{Action, Actor, CoreError, ResolvedAgent, Resource, Result, Role, can};
use uuid::Uuid;

const MAX_TEAMS: i64 = 200;

#[derive(sqlx::FromRow)]
struct Row {
    id: Uuid,
    workspace_id: Uuid,
    name: String,
    lead_member_id: Option<Uuid>,
    version: i32,
    archived_at: Option<DateTime<Utc>>,
    member_ids: Vec<Uuid>,
    project_ids: Vec<Uuid>,
    updated_at: DateTime<Utc>,
}

impl From<Row> for Team {
    fn from(row: Row) -> Self {
        Self {
            id: row.id,
            workspace_id: row.workspace_id,
            name: row.name,
            lead_member_id: row.lead_member_id,
            version: row.version,
            archived_at: row.archived_at,
            member_ids: row.member_ids,
            project_ids: row.project_ids,
            updated_at: row.updated_at,
        }
    }
}

/// Teams of one organization with their roster and their projects that are not
/// archived. `team` narrows to one team; `archived` includes archived teams.
async fn select(
    connection: &mut PgConnection,
    workspace_id: Uuid,
    team: Option<Uuid>,
    archived: bool,
) -> Result<Vec<Row>> {
    sqlx::query_as(
        "SELECT teams.id, teams.workspace_id, teams.name, teams.lead_member_id, teams.version,
                teams.archived_at, teams.updated_at,
                coalesce((SELECT array_agg(team_members.member_id
                                           ORDER BY team_members.created_at, team_members.member_id)
                          FROM team_members WHERE team_members.team_id = teams.id), '{}') AS member_ids,
                coalesce((SELECT array_agg(project_teams.project_id
                                           ORDER BY project_teams.created_at, project_teams.project_id)
                          FROM project_teams
                          JOIN projects ON projects.id = project_teams.project_id AND projects.archived = false
                          WHERE project_teams.team_id = teams.id), '{}') AS project_ids
         FROM teams
         WHERE teams.workspace_id = $1 AND ($2::uuid IS NULL OR teams.id = $2)
           AND ($3 OR teams.archived_at IS NULL)
         ORDER BY lower(teams.name), teams.id
         LIMIT $4",
    )
    .bind(workspace_id)
    .bind(team)
    .bind(archived)
    .bind(MAX_TEAMS)
    .fetch_all(connection)
    .await
    .map_err(database_error)
}

async fn one(connection: &mut PgConnection, workspace_id: Uuid, team: Uuid) -> Result<Team> {
    select(connection, workspace_id, Some(team), true)
        .await?
        .pop()
        .map(Team::from)
        .ok_or(CoreError::NotFound)
}

fn workspace(workspace_id: Uuid) -> Resource {
    Resource {
        workspace_id: Some(workspace_id.to_string()),
        ..Resource::default()
    }
}

/// `team:read`: a member, admin or agent that may read the organization; never a guest.
fn reads(actor: &Actor, workspace_id: Uuid) -> bool {
    actor.role != Role::Guest && can(Some(actor), Action::WorkspaceRead, &workspace(workspace_id))
}

/// `team:manage`: a human admin of the organization.
fn require_manager(actor: &Actor, workspace_id: Uuid) -> Result<()> {
    if can(
        Some(actor),
        Action::WorkspaceManage,
        &workspace(workspace_id),
    ) {
        Ok(())
    } else {
        Err(CoreError::Forbidden)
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

/// A second active team of the same name, ignoring case: the only unique
/// index a write to `teams` can break.
fn named(error: sqlx::Error) -> MutationError {
    if error
        .as_database_error()
        .is_some_and(|error| error.is_unique_violation())
    {
        CoreError::Conflict.into()
    } else {
        error.into()
    }
}

/// The team row, locked for a write, and the acting admin.
async fn managed(connection: &mut PgConnection, user_id: &str, team: Uuid) -> Result<(Uuid, Uuid)> {
    let row: Option<(Uuid, Option<DateTime<Utc>>)> =
        sqlx::query_as("SELECT workspace_id, archived_at FROM teams WHERE id = $1 FOR UPDATE")
            .bind(team)
            .fetch_optional(&mut *connection)
            .await
            .map_err(database_error)?;
    let (workspace_id, _) = row.ok_or(CoreError::NotFound)?;
    let (member, actor) = person(connection, user_id, workspace_id).await?;
    if !reads(&actor, workspace_id) {
        return Err(CoreError::NotFound);
    }
    require_manager(&actor, workspace_id)?;
    Ok((workspace_id, member))
}

/// Roster changes go to active teams only.
async fn require_active(connection: &mut PgConnection, team: Uuid) -> Result<()> {
    let archived: bool =
        sqlx::query_scalar("SELECT archived_at IS NOT NULL FROM teams WHERE id = $1")
            .bind(team)
            .fetch_one(connection)
            .await
            .map_err(database_error)?;
    if archived {
        Err(CoreError::Conflict)
    } else {
        Ok(())
    }
}

/// A person or agent of the organization who is not a guest; `lead` also requires a person.
async fn require_rostered(
    connection: &mut PgConnection,
    workspace_id: Uuid,
    member: Uuid,
    lead: bool,
) -> Result<()> {
    let row: Option<(String, String)> = sqlx::query_as(
        "SELECT kind::text, role::text FROM members WHERE workspace_id = $1 AND id = $2 FOR SHARE",
    )
    .bind(workspace_id)
    .bind(member)
    .fetch_optional(connection)
    .await
    .map_err(database_error)?;
    match row {
        Some((kind, role)) if role != "guest" && (!lead || kind == "person") => Ok(()),
        _ => Err(CoreError::InvalidInput),
    }
}

async fn touch(
    connection: &mut PgConnection,
    team: Uuid,
) -> std::result::Result<(), MutationError> {
    sqlx::query("UPDATE teams SET version = version + 1, updated_at = now() WHERE id = $1")
        .bind(team)
        .execute(connection)
        .await?;
    Ok(())
}

impl Db {
    /// The organization's active teams, for anyone but a guest.
    pub async fn teams(&self, user_id: &str, workspace_id: Uuid) -> Result<Vec<Team>> {
        let mut transaction = self.begin().await?;
        let (_, actor) = person(&mut transaction, user_id, workspace_id).await?;
        if !reads(&actor, workspace_id) {
            return Err(CoreError::Forbidden);
        }
        let rows = select(&mut transaction, workspace_id, None, false).await?;
        transaction.commit().await.map_err(database_error)?;
        Ok(rows.into_iter().map(Team::from).collect())
    }

    /// One team, archived or not. Outside its organization it does not exist.
    pub async fn team(&self, user_id: &str, team: Uuid) -> Result<Team> {
        let mut transaction = self.begin().await?;
        let workspace_id: Uuid = sqlx::query_scalar("SELECT workspace_id FROM teams WHERE id = $1")
            .bind(team)
            .fetch_optional(&mut *transaction)
            .await
            .map_err(database_error)?
            .ok_or(CoreError::NotFound)?;
        let (_, actor) = person(&mut transaction, user_id, workspace_id).await?;
        if !reads(&actor, workspace_id) {
            return Err(CoreError::NotFound);
        }
        let team = one(&mut transaction, workspace_id, team).await?;
        transaction.commit().await.map_err(database_error)?;
        Ok(team)
    }

    /// The calling agent's organization's active teams (the `teams.list` read tool).
    pub async fn agent_teams(&self, agent: &ResolvedAgent) -> Result<Vec<Team>> {
        let mut transaction = self.read_snapshot().await?;
        let actor = require_current_agent_reader(&mut transaction, agent).await?;
        let workspace_id =
            Uuid::parse_str(&actor.workspace_id).map_err(|_| CoreError::Forbidden)?;
        if !reads(&actor, workspace_id) {
            return Err(CoreError::Forbidden);
        }
        let rows = select(&mut transaction, workspace_id, None, false).await?;
        transaction.commit().await.map_err(database_error)?;
        Ok(rows.into_iter().map(Team::from).collect())
    }

    pub async fn create_team(&self, user_id: &str, input: TeamInput) -> Result<Team> {
        let name = validate_name(&input.name)?;
        self.mutate(MutationActor::Person(user_id), async move |connection| {
            let (_, actor) = person(connection, user_id, input.workspace_id).await?;
            require_manager(&actor, input.workspace_id)?;
            if let Some(lead) = input.lead_member_id {
                require_rostered(connection, input.workspace_id, lead, true).await?;
            }
            let id: Uuid = sqlx::query_scalar(
                "INSERT INTO teams (workspace_id, name) VALUES ($1, $2) RETURNING id",
            )
            .bind(input.workspace_id)
            .bind(&name)
            .fetch_one(&mut *connection)
            .await
            .map_err(named)?;
            if let Some(lead) = input.lead_member_id {
                sqlx::query(
                    "INSERT INTO team_members (workspace_id, team_id, member_id) VALUES ($1, $2, $3)",
                )
                .bind(input.workspace_id)
                .bind(id)
                .bind(lead)
                .execute(&mut *connection)
                .await?;
                sqlx::query("UPDATE teams SET lead_member_id = $2 WHERE id = $1")
                    .bind(id)
                    .bind(lead)
                    .execute(&mut *connection)
                    .await?;
            }
            Ok(one(connection, input.workspace_id, id).await?)
        })
        .await
    }

    /// Rename, change the lead (a human member of the team, or none), archive or restore.
    pub async fn edit_team(&self, user_id: &str, team: Uuid, input: TeamEdit) -> Result<Team> {
        let name = validate_name(&input.name)?;
        self.mutate(MutationActor::Person(user_id), async move |connection| {
            let (workspace_id, _) = managed(connection, user_id, team).await?;
            let version: i32 = sqlx::query_scalar("SELECT version FROM teams WHERE id = $1")
                .bind(team)
                .fetch_one(&mut *connection)
                .await?;
            if version != input.version {
                return Err(CoreError::Conflict.into());
            }
            if let Some(lead) = input.lead_member_id {
                require_rostered(connection, workspace_id, lead, true).await?;
                let rostered: bool = sqlx::query_scalar(
                    "SELECT EXISTS (SELECT 1 FROM team_members WHERE team_id = $1 AND member_id = $2)",
                )
                .bind(team)
                .bind(lead)
                .fetch_one(&mut *connection)
                .await?;
                if !rostered {
                    return Err(CoreError::InvalidInput.into());
                }
            }
            sqlx::query(
                "UPDATE teams SET name = $2, lead_member_id = $3,
                        archived_at = CASE WHEN NOT $4 THEN NULL ELSE coalesce(archived_at, now()) END,
                        version = version + 1, updated_at = now()
                 WHERE id = $1",
            )
            .bind(team)
            .bind(&name)
            .bind(input.lead_member_id)
            .bind(input.archived)
            .execute(&mut *connection)
            .await
            .map_err(named)?;
            Ok(one(connection, workspace_id, team).await?)
        })
        .await
    }

    /// Add a person or agent of the organization; adding a member twice changes nothing.
    pub async fn add_team_member(&self, user_id: &str, team: Uuid, member: Uuid) -> Result<Team> {
        self.mutate(MutationActor::Person(user_id), async move |connection| {
            let (workspace_id, _) = managed(connection, user_id, team).await?;
            require_active(connection, team).await?;
            require_rostered(connection, workspace_id, member, false).await?;
            let added = sqlx::query(
                "INSERT INTO team_members (workspace_id, team_id, member_id) VALUES ($1, $2, $3)
                 ON CONFLICT (team_id, member_id) DO NOTHING",
            )
            .bind(workspace_id)
            .bind(team)
            .bind(member)
            .execute(&mut *connection)
            .await?
            .rows_affected();
            if added > 0 {
                touch(connection, team).await?;
            }
            Ok(one(connection, workspace_id, team).await?)
        })
        .await
    }

    /// Remove a member; a lead who leaves the team is no longer its lead.
    pub async fn remove_team_member(
        &self,
        user_id: &str,
        team: Uuid,
        member: Uuid,
    ) -> Result<Team> {
        self.mutate(MutationActor::Person(user_id), async move |connection| {
            let (workspace_id, _) = managed(connection, user_id, team).await?;
            sqlx::query(
                "UPDATE teams SET lead_member_id = NULL WHERE id = $1 AND lead_member_id = $2",
            )
            .bind(team)
            .bind(member)
            .execute(&mut *connection)
            .await?;
            let removed =
                sqlx::query("DELETE FROM team_members WHERE team_id = $1 AND member_id = $2")
                    .bind(team)
                    .bind(member)
                    .execute(&mut *connection)
                    .await?
                    .rows_affected();
            if removed > 0 {
                touch(connection, team).await?;
            }
            Ok(one(connection, workspace_id, team).await?)
        })
        .await
    }

    /// Put a project of the organization in this team, moving it from any other team.
    pub async fn add_team_project(&self, user_id: &str, team: Uuid, project: Uuid) -> Result<Team> {
        self.mutate(MutationActor::Person(user_id), async move |connection| {
            let (workspace_id, _) = managed(connection, user_id, team).await?;
            require_active(connection, team).await?;
            let found: bool = sqlx::query_scalar(
                "SELECT EXISTS (SELECT 1 FROM projects
                                WHERE workspace_id = $1 AND id = $2 AND archived = false)",
            )
            .bind(workspace_id)
            .bind(project)
            .fetch_one(&mut *connection)
            .await?;
            if !found {
                return Err(CoreError::InvalidInput.into());
            }
            let previous: Option<Uuid> = sqlx::query_scalar(
                "SELECT team_id FROM project_teams WHERE project_id = $1 FOR UPDATE",
            )
            .bind(project)
            .fetch_optional(&mut *connection)
            .await?;
            if previous != Some(team) {
                sqlx::query(
                    "INSERT INTO project_teams (workspace_id, project_id, team_id) VALUES ($1, $2, $3)
                     ON CONFLICT (project_id) DO UPDATE SET team_id = EXCLUDED.team_id",
                )
                .bind(workspace_id)
                .bind(project)
                .bind(team)
                .execute(&mut *connection)
                .await?;
                touch(connection, team).await?;
                if let Some(previous) = previous {
                    touch(connection, previous).await?;
                }
            }
            Ok(one(connection, workspace_id, team).await?)
        })
        .await
    }

    /// Take a project out of this team; a project of another team is left as it is.
    pub async fn remove_team_project(
        &self,
        user_id: &str,
        team: Uuid,
        project: Uuid,
    ) -> Result<Team> {
        self.mutate(MutationActor::Person(user_id), async move |connection| {
            let (workspace_id, _) = managed(connection, user_id, team).await?;
            let removed =
                sqlx::query("DELETE FROM project_teams WHERE project_id = $1 AND team_id = $2")
                    .bind(project)
                    .bind(team)
                    .execute(&mut *connection)
                    .await?
                    .rows_affected();
            if removed > 0 {
                touch(connection, team).await?;
            }
            Ok(one(connection, workspace_id, team).await?)
        })
        .await
    }
}
