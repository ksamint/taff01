//! Agent memory (plan 0006 G1, spec agent-access.md AM-1). People propose
//! notes for one agent; the agent's supervisor or an organization admin
//! approves them (the same authority as `grant:decide`). The agent reads only
//! approved notes. An agent has no write path here.
use crate::{
    Db, MutationActor, agent_access::require_current_agent_reader, task_criteria::person,
    write::database_error,
};
use chrono::{DateTime, Utc};
use sqlx::PgConnection;
use taff_contract::{AgentMemory, AgentMemoryInput, AgentMemoryStatus};
use taff_domain::{Action, Actor, CoreError, ResolvedAgent, Resource, Result, Role, can};
use uuid::Uuid;

pub mod proposals;

const COLUMNS: &str =
    "id, workspace_id, agent_id, body, status, proposed_by, approved_by, approved_at, created_at";

#[derive(sqlx::FromRow)]
struct Row {
    id: Uuid,
    workspace_id: Uuid,
    agent_id: Uuid,
    body: String,
    status: String,
    proposed_by: Uuid,
    approved_by: Option<Uuid>,
    approved_at: Option<DateTime<Utc>>,
    created_at: DateTime<Utc>,
}

impl From<Row> for AgentMemory {
    fn from(row: Row) -> Self {
        Self {
            id: row.id,
            workspace_id: row.workspace_id,
            agent_id: row.agent_id,
            body: row.body,
            status: if row.status == "approved" {
                AgentMemoryStatus::Approved
            } else {
                AgentMemoryStatus::Proposed
            },
            proposed_by: row.proposed_by,
            approved_by: row.approved_by,
            approved_at: row.approved_at,
            created_at: row.created_at,
        }
    }
}

struct AgentScope {
    workspace_id: Uuid,
    agent_id: Uuid,
    supervisor_id: Option<Uuid>,
}

impl AgentScope {
    fn resource(&self) -> Resource {
        Resource {
            workspace_id: Some(self.workspace_id.to_string()),
            supervisor_id: self.supervisor_id.map(|id| id.to_string()),
            ..Resource::default()
        }
    }
}

/// The agent member and its supervisor, in an organization that is not archived.
/// Writes lock the agent's member row; the agent's own read runs in a
/// read-only snapshot, where row locks are refused.
async fn agent_scope(
    connection: &mut PgConnection,
    agent_id: Uuid,
    lock: bool,
) -> Result<AgentScope> {
    let row: Option<(Uuid, Option<Uuid>)> = sqlx::query_as(&format!(
        "SELECT members.workspace_id, agent_profiles.supervisor_id
         FROM members
         JOIN workspaces ON workspaces.id = members.workspace_id AND workspaces.archived_at IS NULL
         LEFT JOIN agent_profiles ON agent_profiles.id = members.id
              AND agent_profiles.workspace_id = members.workspace_id
         WHERE members.id = $1 AND members.kind = 'agent'{}",
        if lock { " FOR SHARE OF members" } else { "" }
    ))
    .bind(agent_id)
    .fetch_optional(&mut *connection)
    .await
    .map_err(database_error)?;
    let (workspace_id, mut supervisor_id) = row.ok_or(CoreError::NotFound)?;
    if lock {
        // The nullable side of a LEFT JOIN cannot be row locked. Re-read
        // the assignment under lock before a supervisor issues a decision.
        supervisor_id = sqlx::query_scalar::<_, Option<Uuid>>(
            "SELECT supervisor_id FROM agent_profiles
             WHERE workspace_id=$1 AND id=$2 FOR SHARE",
        )
        .bind(workspace_id)
        .bind(agent_id)
        .fetch_optional(&mut *connection)
        .await
        .map_err(database_error)?
        .flatten();
    }
    Ok(AgentScope {
        workspace_id,
        agent_id,
        supervisor_id,
    })
}

async fn note_scope(connection: &mut PgConnection, id: Uuid) -> Result<(AgentScope, Row)> {
    let row: Row = sqlx::query_as(&format!(
        "SELECT {COLUMNS} FROM agent_memories WHERE id = $1 FOR UPDATE"
    ))
    .bind(id)
    .fetch_optional(&mut *connection)
    .await
    .map_err(database_error)?
    .ok_or(CoreError::NotFound)?;
    let scope = agent_scope(connection, row.agent_id, true).await?;
    Ok((scope, row))
}

fn require(actor: &Actor, action: Action, scope: &AgentScope) -> Result<()> {
    if can(Some(actor), action, &scope.resource()) {
        Ok(())
    } else {
        Err(CoreError::Forbidden)
    }
}

/// The agent's supervisor or an admin of its organization.
fn decides(actor: &Actor, scope: &AgentScope) -> bool {
    can(Some(actor), Action::GrantDecide, &scope.resource())
}

fn validate_body(body: &str) -> Result<()> {
    // Match JavaScript trim(), including BOM and excluding NEL.
    let blank = body
        .trim_matches(|c: char| c == '\u{feff}' || (c.is_whitespace() && c != '\u{0085}'))
        .is_empty();
    if blank || body.chars().count() > 500 || body.contains('\0') {
        Err(CoreError::InvalidInput)
    } else {
        Ok(())
    }
}

async fn list(
    connection: &mut PgConnection,
    scope: &AgentScope,
    approved_only: bool,
) -> Result<Vec<AgentMemory>> {
    let rows: Vec<Row> = sqlx::query_as(&format!(
        "SELECT {COLUMNS} FROM agent_memories
         WHERE workspace_id = $1 AND agent_id = $2 AND ($3 = false OR status = 'approved')
         ORDER BY created_at DESC, id DESC LIMIT 200"
    ))
    .bind(scope.workspace_id)
    .bind(scope.agent_id)
    .bind(approved_only)
    .fetch_all(connection)
    .await
    .map_err(database_error)?;
    Ok(rows.into_iter().map(AgentMemory::from).collect())
}

impl Db {
    /// Every note about one agent, for people who can read its organization.
    pub async fn agent_memories(&self, user_id: &str, agent_id: Uuid) -> Result<Vec<AgentMemory>> {
        let mut transaction = self.begin().await?;
        let scope = agent_scope(&mut transaction, agent_id, false).await?;
        let (_, actor) = person(&mut transaction, user_id, scope.workspace_id).await?;
        require(&actor, Action::WorkspaceRead, &scope)?;
        let notes = list(&mut transaction, &scope, false).await?;
        transaction.commit().await.map_err(database_error)?;
        Ok(notes)
    }

    /// The calling agent's own approved notes; never another agent's, never a proposal.
    pub async fn agent_own_memories(&self, agent: &ResolvedAgent) -> Result<Vec<AgentMemory>> {
        let mut transaction = self.read_snapshot().await?;
        let actor = require_current_agent_reader(&mut transaction, agent).await?;
        let agent_id = Uuid::parse_str(&actor.id).map_err(|_| CoreError::Forbidden)?;
        let scope = agent_scope(&mut transaction, agent_id, false).await?;
        let notes = list(&mut transaction, &scope, true).await?;
        transaction.commit().await.map_err(database_error)?;
        Ok(notes)
    }

    /// A member or admin proposes a note. A person who may decide it saves it approved.
    pub async fn propose_agent_memory(
        &self,
        user_id: &str,
        input: AgentMemoryInput,
    ) -> Result<AgentMemory> {
        validate_body(&input.body)?;
        self.mutate(MutationActor::Person(user_id), async move |connection| {
            let scope = agent_scope(connection, input.agent_id, true).await?;
            let (member, actor) = person(connection, user_id, scope.workspace_id).await?;
            if actor.role == Role::Guest {
                return Err(CoreError::Forbidden.into());
            }
            let approve = decides(&actor, &scope);
            let row: Row = sqlx::query_as(&format!(
                "INSERT INTO agent_memories (workspace_id, agent_id, body, status, proposed_by, approved_by, approved_at)
                 VALUES ($1, $2, $3, CASE WHEN $5 THEN 'approved' ELSE 'proposed' END, $4,
                         CASE WHEN $5 THEN $4 END, CASE WHEN $5 THEN now() END)
                 RETURNING {COLUMNS}"
            ))
            .bind(scope.workspace_id)
            .bind(scope.agent_id)
            .bind(&input.body)
            .bind(member)
            .bind(approve)
            .fetch_one(connection)
            .await?;
            Ok(row.into())
        })
        .await
    }

    /// The agent's supervisor or an admin approves a proposed note.
    pub async fn approve_agent_memory(&self, user_id: &str, id: Uuid) -> Result<AgentMemory> {
        self.mutate(MutationActor::Person(user_id), async move |connection| {
            let (scope, row) = note_scope(connection, id).await?;
            let (member, actor) = person(connection, user_id, scope.workspace_id).await?;
            require(&actor, Action::GrantDecide, &scope)?;
            if row.status == "approved" {
                return Ok(row.into());
            }
            let row: Row = sqlx::query_as(&format!(
                "UPDATE agent_memories SET status = 'approved', approved_by = $2, approved_at = now(), updated_at = now()
                 WHERE id = $1 RETURNING {COLUMNS}"
            ))
            .bind(id)
            .bind(member)
            .fetch_one(connection)
            .await?;
            Ok(row.into())
        })
        .await
    }

    /// The supervisor or an admin rewrites a note; the rewrite counts as their approval.
    pub async fn edit_agent_memory(
        &self,
        user_id: &str,
        id: Uuid,
        body: String,
    ) -> Result<AgentMemory> {
        validate_body(&body)?;
        self.mutate(MutationActor::Person(user_id), async move |connection| {
            let (scope, _) = note_scope(connection, id).await?;
            let (member, actor) = person(connection, user_id, scope.workspace_id).await?;
            require(&actor, Action::GrantDecide, &scope)?;
            let row: Row = sqlx::query_as(&format!(
                "UPDATE agent_memories SET body = $2, status = 'approved', approved_by = $3, approved_at = now(), updated_at = now()
                 WHERE id = $1 RETURNING {COLUMNS}"
            ))
            .bind(id)
            .bind(&body)
            .bind(member)
            .fetch_one(connection)
            .await?;
            Ok(row.into())
        })
        .await
    }

    /// The supervisor or an admin forgets a note; its proposer may withdraw it while it is proposed.
    pub async fn forget_agent_memory(&self, user_id: &str, id: Uuid) -> Result<()> {
        self.mutate(MutationActor::Person(user_id), async move |connection| {
            let (scope, row) = note_scope(connection, id).await?;
            let (member, actor) = person(connection, user_id, scope.workspace_id).await?;
            let withdraw = row.status == "proposed" && row.proposed_by == member;
            if !withdraw && !decides(&actor, &scope) {
                return Err(CoreError::Forbidden.into());
            }
            sqlx::query("DELETE FROM agent_memories WHERE id = $1")
                .bind(id)
                .execute(connection)
                .await?;
            Ok(())
        })
        .await
    }
}
