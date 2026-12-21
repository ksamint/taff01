//! Owner-only previews. No task read, dispatcher or token check consults drafts.
//! Never interpret an empty or invalidated selection as all available executors.
use crate::{Db, MutationActor, task_criteria::person, write::database_error};
use serde::{Deserialize, Serialize};
use sqlx::{PgConnection, types::Json};
use taff_domain::{Action, CoreError, Resource, Result, can};
use taff_worker::{Executor, Policy, Provider};
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SaveDraft {
    workspace_id: Uuid,
    task_version: i32,
    agent_id: Uuid,
    version: i32,
    policy_version: i32,
    registry_version: i32,
    executor_ids: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Draft {
    preview_only: bool,
    workspace_id: Uuid,
    task_id: Uuid,
    task_version: i32,
    agent_id: Uuid,
    version: i32,
    policy_version: i32,
    registry_version: i32,
    executors: Vec<Executor>,
    executor_ids: Vec<String>,
    restricted: bool,
    policy_restricted: bool,
    stale: bool,
}

#[derive(sqlx::FromRow)]
struct Stored {
    version: i32,
    task_version: i32,
    owner_id: Uuid,
    agent_id: Uuid,
    policy_version: i32,
    registry_version: i32,
    executor_ids: Vec<String>,
}

impl Draft {
    fn valid(&self, ids: &[String]) -> bool {
        !ids.is_empty()
            && ids.len() <= self.executors.len()
            && ids.iter().enumerate().all(|(index, id)| {
                !ids[..index].contains(id) && self.executors.iter().any(|e| e.id == *id)
            })
    }

    fn select(&mut self, ids: &[String]) {
        // An owner's selection narrows the administrator's list without
        // reordering it. A stale draft always has an empty, blocked preview.
        self.executor_ids = self
            .executors
            .iter()
            .filter(|e| ids.contains(&e.id))
            .map(|e| e.id.clone())
            .collect();
        self.restricted =
            self.policy_restricted || self.stale || self.executor_ids.len() < self.executors.len();
    }
}

async fn snapshot(conn: &mut PgConnection, user: &str, task: Uuid) -> Result<(Uuid, Draft)> {
    let (workspace, owner, task_version, agent) = sqlx::query_as::<_, (Uuid, Uuid, i32, Uuid)>(
        "SELECT t.workspace_id,t.owner_id,t.version,a.id FROM tasks t
        JOIN members a ON a.workspace_id=t.workspace_id AND a.id=t.worker_id AND a.kind='agent'
        WHERE t.id=$1 AND t.archived_at IS NULL FOR SHARE OF t,a",
    )
    .bind(task)
    .fetch_optional(&mut *conn)
    .await
    .map_err(database_error)?
    .ok_or(CoreError::NotFound)?;
    let (member, actor) = person(conn, user, workspace).await?;
    if member != owner
        || !can(
            Some(&actor),
            Action::TaskAssign,
            &Resource {
                workspace_id: Some(workspace.to_string()),
                owner_id: Some(owner.to_string()),
                ..Resource::default()
            },
        )
    {
        return Err(CoreError::Forbidden);
    }

    let (policy_version, Json(policy)) = sqlx::query_as::<_, (i32, Json<Policy>)>(
        "SELECT version,policy FROM agent_policy_revisions
         WHERE workspace_id=$1 ORDER BY version DESC LIMIT 1",
    )
    .bind(workspace)
    .fetch_optional(&mut *conn)
    .await
    .map_err(database_error)?
    .unwrap_or_default();
    let (registry_version, Json(providers)) = sqlx::query_as::<_, (i32, Json<Vec<Provider>>)>(
        "SELECT version,providers FROM model_registry_revisions ORDER BY version DESC LIMIT 1",
    )
    .fetch_optional(&mut *conn)
    .await
    .map_err(database_error)?
    .unwrap_or_default();
    let previous = sqlx::query_as::<_, Stored>(
        "SELECT version,task_version,owner_id,agent_id,policy_version,registry_version,executor_ids
         FROM task_execution_policy_drafts
         WHERE workspace_id=$1 AND task_id=$2 ORDER BY version DESC LIMIT 1",
    )
    .bind(workspace)
    .bind(task)
    .fetch_optional(conn)
    .await
    .map_err(database_error)?;

    let preview = policy.preview(&providers, agent, &[], "task");
    let executors = preview
        .eligible
        .iter()
        .filter_map(|id| {
            policy
                .executors
                .iter()
                .find(|entry| entry.id == *id)
                .cloned()
        })
        .collect();
    let mut view = Draft {
        preview_only: true,
        workspace_id: workspace,
        task_id: task,
        task_version,
        agent_id: agent,
        version: 0,
        policy_version,
        registry_version,
        executors,
        executor_ids: preview.eligible,
        restricted: policy.restricted,
        policy_restricted: policy.restricted,
        stale: false,
    };
    if let Some(saved) = previous {
        view.version = saved.version;
        // Even if an executor slug is later reused for a different executor,
        // a draft never follows it through a policy or registry revision.
        view.stale = saved.task_version != task_version
            || saved.owner_id != owner
            || saved.agent_id != agent
            || saved.policy_version != policy_version
            || saved.registry_version != registry_version
            || !view.valid(&saved.executor_ids);
        view.select(if view.stale { &[] } else { &saved.executor_ids });
    }
    Ok((owner, view))
}

impl Db {
    pub async fn task_execution_policy(&self, user: &str, task: Uuid) -> Result<Draft> {
        let mut tx = self
            .start_transaction("BEGIN ISOLATION LEVEL REPEATABLE READ")
            .await?;
        let (_, view) = snapshot(&mut tx, user, task).await?;
        tx.commit().await.map_err(database_error)?;
        Ok(view)
    }

    pub async fn save_task_execution_policy(
        &self,
        user: &str,
        task: Uuid,
        input: SaveDraft,
    ) -> Result<Draft> {
        self.mutate(MutationActor::Person(user), async move |conn| {
            // Same lock order as the registry and organization editors.
            sqlx::query("SELECT pg_advisory_xact_lock_shared(hashtextextended('taff:models',0))")
                .execute(&mut *conn)
                .await?;
            sqlx::query("SELECT pg_advisory_xact_lock_shared(hashtextextended($1,0))")
                .bind(format!("taff:policies:{}", input.workspace_id))
                .execute(&mut *conn)
                .await?;
            let (owner, mut view) = snapshot(conn, user, task).await?;
            if input.workspace_id != view.workspace_id
                || input.agent_id != view.agent_id
                || input.version != view.version
                || input.policy_version != view.policy_version
                || input.registry_version != view.registry_version
                || input.task_version != view.task_version
            {
                return Err(CoreError::Conflict.into());
            }
            if !view.valid(&input.executor_ids) {
                return Err(CoreError::InvalidInput.into());
            }
            view.stale = false;
            view.select(&input.executor_ids);
            view.version = view.version.checked_add(1).ok_or(CoreError::Conflict)?;
            let saved = sqlx::query(
                "INSERT INTO task_execution_policy_drafts
                 (workspace_id,task_id,task_version,owner_id,agent_id,policy_version,
                  registry_version,version,executor_ids)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING",
            )
            .bind(view.workspace_id)
            .bind(task)
            .bind(view.task_version)
            .bind(owner)
            .bind(view.agent_id)
            .bind(view.policy_version)
            .bind(view.registry_version)
            .bind(view.version)
            .bind(&view.executor_ids)
            .execute(conn)
            .await?;
            if saved.rows_affected() != 1 {
                return Err(CoreError::Conflict.into());
            }
            Ok(view)
        })
        .await
    }
}

#[cfg(test)]
mod tests;
