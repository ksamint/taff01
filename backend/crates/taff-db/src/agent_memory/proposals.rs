//! Only review metadata enters the learner. A human decision is the sole
//! path from this queue to agent_memories, including after an explicit rescan.
use super::{AgentScope, agent_scope, require, validate_body};
use crate::{
    Db, MutationActor, MutationError, run_reviews::accepted, task_criteria::person,
    write::database_error,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{PgConnection, postgres::PgListener};
use taff_domain::{Action, CoreError, Result};
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(tag = "decision", rename_all = "camelCase", deny_unknown_fields)]
pub enum Decision {
    Approve { body: Option<String> },
    Reject {},
}

#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Proposal {
    pub id: Uuid,
    pub workspace_id: Uuid,
    pub agent_id: Uuid,
    pub run_id: Uuid,
    pub run_version: i32,
    pub signal: String,
    pub status: String,
    pub memory_id: Option<Uuid>,
    pub duplicate: bool,
    pub created_at: DateTime<Utc>,
    pub decided_at: Option<DateTime<Utc>>,
    pub decided_by: Option<Uuid>,
    #[sqlx(skip)]
    pub body: &'static str,
}

fn lesson(signal: &str) -> &'static str {
    match signal {
        "corrected" => {
            "After a reviewer requests changes, check each affected artifact again and explain how you addressed each request before resubmitting."
        }
        _ => {
            "Before submission, match each artifact to the task description, include a way to verify the result, and check that the work stayed within granted permissions."
        }
    }
}

async fn authorized(
    conn: &mut PgConnection,
    user: &str,
    agent: Uuid,
) -> Result<(AgentScope, Uuid)> {
    let scope = agent_scope(conn, agent, true).await?;
    let (member, actor) = person(conn, user, scope.workspace_id).await?;
    require(&actor, Action::GrantDecide, &scope)?;
    Ok((scope, member))
}

async fn scan(
    conn: &mut PgConnection,
    scope: &AgentScope,
    run: Option<Uuid>,
) -> std::result::Result<(), MutationError> {
    let reviewed = accepted(conn, scope.workspace_id, scope.agent_id, run).await?;
    let ids: Vec<_> = reviewed.iter().map(|(id, _, _)| *id).collect();
    let allowed = unrestricted(conn, scope, &ids).await?;
    // Most recent eligible source per lesson, also for a full rescan.
    let mut seen = std::collections::HashSet::new();
    for (run, version, corrected) in reviewed {
        if !allowed.contains(&run) || !seen.insert(corrected) {
            continue;
        }
        let signal = if corrected { "corrected" } else { "accepted" };
        sqlx::query(
            "INSERT INTO agent_memory_proposals (workspace_id,agent_id,run_id,run_version,signal)
             VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING",
        )
        .bind(scope.workspace_id)
        .bind(scope.agent_id)
        .bind(run)
        .bind(version)
        .bind(signal)
        .execute(&mut *conn)
        .await?;
    }
    Ok(())
}

/// Until approved notes have executor-specific access, exclude every task
/// with a selection draft, and any source ever under Restricted since start.
/// Serialize with both policy and draft writes, including their first insert.
async fn unrestricted(
    conn: &mut PgConnection,
    scope: &AgentScope,
    runs: &[Uuid],
) -> Result<Vec<Uuid>> {
    if runs.is_empty() {
        return Ok(vec![]);
    }
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))")
        .bind(format!("taff:policies:{}", scope.workspace_id))
        .execute(&mut *conn)
        .await
        .map_err(database_error)?;
    sqlx::query_scalar(
        "SELECT r.id FROM runs r WHERE r.workspace_id=$1 AND r.agent_id=$2 AND r.id=ANY($3)
         AND NOT EXISTS (SELECT 1 FROM task_execution_policy_drafts d
           WHERE d.workspace_id=r.workspace_id AND d.task_id=r.task_id)
         AND NOT EXISTS (SELECT 1 FROM agent_policy_revisions p WHERE p.workspace_id=r.workspace_id
           AND p.policy->'restricted' IS DISTINCT FROM 'false'::jsonb
           AND (p.created_at>=r.started_at OR p.version=(
             SELECT max(v.version) FROM agent_policy_revisions v
             WHERE v.workspace_id=r.workspace_id AND v.created_at<r.started_at)))",
    )
    .bind(scope.workspace_id)
    .bind(scope.agent_id)
    .bind(runs)
    .fetch_all(conn)
    .await
    .map_err(database_error)
}

async fn list(conn: &mut PgConnection, scope: &AgentScope) -> Result<Vec<Proposal>> {
    let mut rows: Vec<Proposal> = sqlx::query_as(
        "SELECT p.* FROM agent_memory_proposals p
         JOIN runs r ON r.workspace_id=p.workspace_id AND r.agent_id=p.agent_id
          AND r.id=p.run_id AND r.version=p.run_version AND r.status='completed'
         JOIN tasks t ON t.workspace_id=r.workspace_id AND t.id=r.task_id AND t.archived_at IS NULL
         WHERE p.workspace_id=$1 AND p.agent_id=$2 ORDER BY p.created_at DESC,p.id DESC",
    )
    .bind(scope.workspace_id)
    .bind(scope.agent_id)
    .fetch_all(&mut *conn)
    .await
    .map_err(database_error)?;
    let ids: Vec<_> = rows.iter().map(|row| row.run_id).collect();
    let allowed = unrestricted(conn, scope, &ids).await?;
    rows.retain(|row| allowed.contains(&row.run_id));
    for row in &mut rows {
        row.body = lesson(&row.signal);
    }
    Ok(rows)
}

async fn publish(
    conn: &mut PgConnection,
    row: &Proposal,
    member: Uuid,
    body: &str,
) -> std::result::Result<(Uuid, bool), MutationError> {
    validate_body(body)?;
    // Serialize approvals of different lessons edited into the same wording.
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended('taff:memory:'||$1::uuid::text,0))")
        .bind(row.agent_id)
        .execute(&mut *conn)
        .await?;
    let existing = sqlx::query_scalar(
        "SELECT id FROM agent_memories WHERE workspace_id=$1 AND agent_id=$2 AND status='approved'
         AND lower(btrim(body))=lower(btrim($3)) ORDER BY id LIMIT 1 FOR SHARE",
    )
    .bind(row.workspace_id)
    .bind(row.agent_id)
    .bind(body)
    .fetch_optional(&mut *conn)
    .await?;
    if let Some(id) = existing {
        return Ok((id, true));
    }
    let id = sqlx::query_scalar(
        "INSERT INTO agent_memories (workspace_id,agent_id,body,status,proposed_by,approved_by,approved_at)
         VALUES ($1,$2,$3,'approved',$4,$4,now()) RETURNING id"
    ).bind(row.workspace_id).bind(row.agent_id).bind(body).bind(member).fetch_one(conn).await?;
    Ok((id, false))
}

impl Db {
    pub async fn memory_proposals(&self, user: &str, agent: Uuid) -> Result<Vec<Proposal>> {
        let mut tx = self.begin().await?;
        let (scope, _) = authorized(&mut tx, user, agent).await?;
        let result = list(&mut tx, &scope).await?;
        tx.commit().await.map_err(database_error)?;
        Ok(result)
    }

    pub async fn scan_memory_proposals(&self, user: &str, agent: Uuid) -> Result<Vec<Proposal>> {
        self.mutate(MutationActor::Person(user), async |conn| {
            let (scope, _) = authorized(conn, user, agent).await?;
            scan(conn, &scope, None).await?;
            Ok(list(conn, &scope).await?)
        })
        .await
    }

    pub async fn decide_memory_proposal(
        &self,
        user: &str,
        id: Uuid,
        input: Decision,
    ) -> Result<Proposal> {
        self.mutate(MutationActor::Person(user), async move |conn| {
            let mut row: Proposal = sqlx::query_as("SELECT * FROM agent_memory_proposals WHERE id=$1 FOR UPDATE")
                .bind(id).fetch_optional(&mut *conn).await?.ok_or(CoreError::NotFound)?;
            let (scope,member) = authorized(conn,user,row.agent_id).await?;
            let current = accepted(conn,scope.workspace_id,scope.agent_id,Some(row.run_id)).await?;
            if row.workspace_id != scope.workspace_id || row.status != "pending" ||
                !current.contains(&(row.run_id, row.run_version, row.signal=="corrected")) ||
                unrestricted(conn,&scope,&[row.run_id]).await?.is_empty() {
                return Err(CoreError::Conflict.into());
            }
            let (status,memory,duplicate) = match input {
                Decision::Reject {} => ("rejected",None,false),
                Decision::Approve { body } => {
                    let (id,duplicate) = publish(conn,&row,member,body.as_deref().unwrap_or_else(||lesson(&row.signal))).await?;
                    ("approved",Some(id),duplicate)
                }
            };
            row = sqlx::query_as(
                "UPDATE agent_memory_proposals SET status=$2,memory_id=$3,duplicate=$4,decided_by=$5,decided_at=now()
                 WHERE id=$1 RETURNING *"
            ).bind(id).bind(status).bind(memory).bind(duplicate).bind(member).fetch_one(conn).await?;
            row.body = lesson(&row.signal);
            Ok(row)
        }).await
    }

    async fn learn_from_completion(&self, run: Uuid) -> Result<()> {
        self.mutate(MutationActor::MemoryProposals, async |conn| {
            let agent = sqlx::query_scalar(
                "SELECT r.agent_id FROM runs r JOIN workspaces w ON w.id=r.workspace_id
                WHERE r.id=$1 AND r.status='completed' AND w.archived_at IS NULL",
            )
            .bind(run)
            .fetch_optional(&mut *conn)
            .await?;
            if let Some(agent) = agent {
                let scope = agent_scope(conn, agent, true).await?;
                scan(conn, &scope, Some(run)).await?;
            }
            Ok(())
        })
        .await
    }

    // Notifications are wakeups only. Re-read the committed version and proof
    // under locks. A supervisor can rescan after downtime or missed events.
    pub async fn listen_for_memory_proposals(&self) -> Result<()> {
        let mut listener = PgListener::connect_with(&self.pool)
            .await
            .map_err(database_error)?;
        listener
            .listen("taff_changes")
            .await
            .map_err(database_error)?;
        loop {
            let event = listener.recv().await.map_err(database_error)?;
            if let Ok(change) = serde_json::from_str::<RunChange>(event.payload())
                && change.action == "runs.update"
                && self
                    .learn_from_completion(change.resource_id)
                    .await
                    .is_err()
            {
                eprintln!("Agent memory proposal skipped. A supervisor can rescan the review.");
            }
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RunChange {
    resource_id: Uuid,
    action: String,
}
