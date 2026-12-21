//! Preserve the original completion history. Retrospective decisions cannot
//! change a run, transfer data, or generate a live acceptance event.
use crate::{Db, MutationActor, task_criteria::person, write::database_error};
use serde::{Deserialize, Serialize};
use sqlx::PgConnection;
use taff_domain::{Action, Actor, CoreError, Resource, Result, can};
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Retrospective {
    version: i32,
    decision: String,
    reason: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Evidence {
    pub run_id: Uuid,
    pub version: i32,
    pub outcome: &'static str,
    pub can_review: bool,
    pub retrospective: Option<String>,
}

#[derive(sqlx::FromRow)]
struct Completion {
    run_id: Uuid,
    version: i32,
    owner_id: Uuid,
    artifacts: i64,
    approvals: i64,
    rejected: bool,
    done_notice: bool,
    verified: bool,
    blank_checks: bool,
    known_version: bool,
    corrected: bool,
    decision: Option<String>,
}

impl Completion {
    fn outcome(&self) -> &'static str {
        // A blank checklist alone proves nothing. Only the historical
        // auto-completion branch inserted a 'done' inbox item at submission.
        if !self.known_version || self.artifacts == 0 || self.rejected {
            "unknown"
        } else if self.verified && self.artifacts == self.approvals && !self.done_notice {
            "accepted"
        } else if self.done_notice && self.blank_checks && self.approvals == 0 {
            "automatic"
        } else {
            "unknown"
        }
    }

    fn evidence(self, actor: &Actor, supervisor: Option<Uuid>) -> Evidence {
        let outcome = self.outcome();
        let can_review = outcome == "automatic"
            && self.decision.is_none()
            && can(
                Some(actor),
                Action::TaskReview,
                &Resource {
                    workspace_id: Some(actor.workspace_id.clone()),
                    owner_id: Some(self.owner_id.to_string()),
                    supervisor_id: supervisor.map(|id| id.to_string()),
                    ..Resource::default()
                },
            );
        Evidence {
            run_id: self.run_id,
            version: self.version,
            outcome,
            can_review,
            retrospective: self.decision,
        }
    }
}

async fn workspace(
    conn: &mut PgConnection,
    agent: Option<Uuid>,
    run: Option<Uuid>,
) -> Result<(Uuid, Uuid)> {
    sqlx::query_as(
        "SELECT workspace_id,id FROM members WHERE kind='agent'
      AND id=COALESCE($1,(SELECT agent_id FROM runs WHERE id=$2)) FOR SHARE",
    )
    .bind(agent)
    .bind(run)
    .fetch_optional(conn)
    .await
    .map_err(database_error)?
    .ok_or(CoreError::NotFound)
}

async fn evidence(
    conn: &mut PgConnection,
    actor: &Actor,
    workspace: Uuid,
    agent: Uuid,
    run: Option<Uuid>,
) -> Result<Vec<Evidence>> {
    if !can(
        Some(actor),
        Action::WorkspaceRead,
        &Resource {
            workspace_id: Some(workspace.to_string()),
            ..Resource::default()
        },
    ) {
        return Err(CoreError::Forbidden);
    }
    let supervisor: Option<Uuid> = sqlx::query_scalar::<_, Option<Uuid>>(
        "SELECT supervisor_id FROM agent_profiles WHERE workspace_id=$1 AND id=$2 FOR SHARE",
    )
    .bind(workspace)
    .bind(agent)
    .fetch_optional(&mut *conn)
    .await
    .map_err(database_error)?
    .flatten();
    Ok(completions(conn, workspace, agent, run)
        .await?
        .into_iter()
        .map(|r| r.evidence(actor, supervisor))
        .collect())
}

pub(crate) async fn accepted(
    conn: &mut PgConnection,
    workspace: Uuid,
    agent: Uuid,
    run: Option<Uuid>,
) -> Result<Vec<(Uuid, i32, bool)>> {
    Ok(completions(conn, workspace, agent, run)
        .await?
        .into_iter()
        .filter(|r| r.outcome() == "accepted" && r.decision.is_none())
        .map(|r| (r.run_id, r.version, r.corrected))
        .collect())
}

async fn completions(
    conn: &mut PgConnection,
    workspace: Uuid,
    agent: Uuid,
    run: Option<Uuid>,
) -> Result<Vec<Completion>> {
    // Activity and review/inbox rows use the database transaction timestamp.
    // Prior submissions must never count as approvals of the latest version.
    sqlx::query_as(
        r#"
       WITH recent AS MATERIALIZED (
          SELECT r.id,r.version,r.started_at,t.owner_id FROM runs r JOIN tasks t ON t.id=r.task_id AND t.workspace_id=r.workspace_id
          WHERE r.workspace_id=$1 AND r.agent_id=$2 AND ($3::uuid IS NULL OR r.id=$3)
          AND r.status='completed' AND t.archived_at IS NULL
          ORDER BY r.started_at DESC,r.id DESC LIMIT 100 FOR SHARE OF t,r
       ), changes AS (
          SELECT a.resource_id,max(a.created_at) AS finished, count(*) AS updates
          FROM activity a JOIN recent r ON r.id::text=a.resource_id
          WHERE a.workspace_id=$1 AND a.action='runs.update' GROUP BY a.resource_id
       )
       SELECT r.id AS run_id,r.version,r.owner_id,
          COALESCE(ch.updates=r.version-1,false) AS known_version,
          EXISTS(SELECT 1 FROM review_items i JOIN members m ON m.id=i.reviewed_by
             AND m.workspace_id=i.workspace_id AND m.kind='person'
             JOIN activity a ON a.workspace_id=i.workspace_id AND a.resource_id=i.run_id::text
             AND a.action='runs.update' AND a.actor_id=m.user_id AND a.created_at=i.created_at
             WHERE i.workspace_id=$1 AND i.run_id=r.id AND i.created_at<ch.finished
             AND i.decision='request_changes') AS corrected,
          COALESCE(c.matches_description AND c.verifiable AND c.within_permissions,false) AS verified,
          COALESCE(NOT c.matches_description AND NOT c.verifiable AND NOT c.within_permissions,false) AS blank_checks,
          (SELECT count(*) FROM run_artifacts WHERE workspace_id=$1 AND run_id=r.id) AS artifacts,
          (SELECT count(DISTINCT i.artifact_id) FROM review_items i JOIN members m ON m.id=i.reviewed_by
             AND m.workspace_id=i.workspace_id AND m.kind='person' WHERE i.workspace_id=$1 AND i.run_id=r.id
             AND i.created_at=ch.finished AND i.decision='approve') AS approvals,
          EXISTS(SELECT 1 FROM review_items WHERE workspace_id=$1 AND run_id=r.id
             AND created_at=ch.finished AND decision<>'approve') AS rejected,
          EXISTS(SELECT 1 FROM inbox_items WHERE workspace_id=$1 AND run_id=r.id
             AND kind='done' AND created_at=ch.finished) AS done_notice,
          rr.decision
       FROM recent r LEFT JOIN changes ch ON ch.resource_id=r.id::text
       LEFT JOIN review_checks c ON c.workspace_id=$1 AND c.id=r.id
       LEFT JOIN run_retrospectives rr ON rr.workspace_id=$1 AND rr.run_id=r.id AND rr.run_version=r.version
       ORDER BY r.started_at DESC,r.id DESC
    "#,
    )
    .bind(workspace)
    .bind(agent)
    .bind(run)
    .fetch_all(conn)
    .await
    .map_err(database_error)
}

impl Db {
    pub async fn run_completions(
        &self,
        user: &str,
        agent: Option<Uuid>,
        run: Option<Uuid>,
    ) -> Result<Vec<Evidence>> {
        let mut tx = self
            .start_transaction("BEGIN ISOLATION LEVEL REPEATABLE READ")
            .await?;
        let (ws, agent) = workspace(&mut tx, agent, run).await?;
        let (_, actor) = person(&mut tx, user, ws).await?;
        let results = evidence(&mut tx, &actor, ws, agent, run).await?;
        tx.commit().await.map_err(database_error)?;
        Ok(results)
    }

    pub async fn review_history(
        &self,
        user: &str,
        run: Uuid,
        input: Retrospective,
    ) -> Result<Evidence> {
        let reason = input.reason.trim();
        if reason.is_empty()
            || reason.chars().count() > 1000
            || reason.contains('\0')
            || !matches!(input.decision.as_str(), "approve" | "request_changes")
        {
            return Err(CoreError::InvalidInput);
        }
        self.mutate(MutationActor::Person(user), async |conn| {
            let (ws, agent) = workspace(conn, None, Some(run)).await?;
            let (member, actor) = person(conn, user, ws).await?;
            let mut result = evidence(conn, &actor, ws, agent, Some(run))
                .await?
                .pop()
                .ok_or(CoreError::NotFound)?;
            if result.version != input.version || result.retrospective.is_some() {
                return Err(CoreError::Conflict.into());
            }
            if !result.can_review {
                return Err(CoreError::Forbidden.into());
            }
            let added = sqlx::query(
                "INSERT INTO run_retrospectives
                 (workspace_id,run_id,reviewer_id,run_version,decision,reason)
                 VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING",
            )
            .bind(ws)
            .bind(run)
            .bind(member)
            .bind(input.version)
            .bind(&input.decision)
            .bind(reason)
            .execute(conn)
            .await?;
            if added.rows_affected() != 1 {
                return Err(CoreError::Conflict.into());
            }
            result.retrospective = Some(input.decision.clone());
            result.can_review = false;
            Ok(result)
        })
        .await
    }
}

#[cfg(test)]
mod tests;
