use crate::{Db, write::database_error};
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use sqlx::{Executor, PgConnection, Postgres};
use taff_domain::{
    Action, Actor, AgentPrincipal, CoreError, MemberKind, ResolvedAgent, Resource, Result, can,
    hash_token,
};
use uuid::{Uuid, Variant};

fn decode<T: DeserializeOwned>(value: Value) -> Result<T> {
    serde_json::from_value(value).map_err(|error| CoreError::Other(error.into()))
}

fn workspace_uuid(raw: &str) -> Result<Uuid> {
    let id = Uuid::parse_str(raw).map_err(|_| CoreError::InvalidInput)?;
    let rfc = (1..=8).contains(&id.get_version_num()) && id.get_variant() == Variant::RFC4122;
    if raw.len() == 36 && (rfc || id.is_nil() || raw == "ffffffff-ffff-ffff-ffff-ffffffffffff") {
        Ok(id)
    } else {
        Err(CoreError::InvalidInput)
    }
}

impl Db {
    /// Authenticates the bearer against its live home token. Workspace authority is resolved separately.
    pub async fn authenticate_agent_token(
        &self,
        token: &str,
        pepper: &str,
    ) -> Result<Option<AgentPrincipal>> {
        if !token.starts_with("taff_") || token.encode_utf16().take(201).count() > 200 {
            return Ok(None);
        }
        let hash = hash_token(token, pepper);
        let token = sqlx::query!(
            "SELECT t.id, t.member_id, t.workspace_id, t.scopes
             FROM agent_tokens t JOIN workspaces w ON w.id = t.workspace_id
             WHERE t.hash = $1 AND t.revoked_at IS NULL AND w.archived_at IS NULL
               AND (t.expires_at IS NULL OR t.expires_at > now())",
            hash,
        )
        .fetch_optional(&self.pool)
        .await
        .map_err(database_error)?;
        token
            .map(|row| {
                Ok(AgentPrincipal {
                    token_id: row.id,
                    member_id: row.member_id,
                    workspace_id: row.workspace_id.to_string(),
                    scopes: decode(json!(row.scopes))?,
                })
            })
            .transpose()
    }

    /// Reads the current grant, member, and permissions in a single database snapshot.
    pub async fn resolve_agent_workspace(
        &self,
        bearer: &AgentPrincipal,
        requested_workspace: Option<&str>,
    ) -> Result<ResolvedAgent> {
        resolve_agent_workspace_in(&self.pool, bearer, requested_workspace).await
    }
}

pub(crate) async fn current_agent_actor(
    connection: &mut PgConnection,
    agent: &ResolvedAgent,
) -> Result<Actor> {
    let current = resolve_agent_workspace_in(connection, &agent.principal, None).await?;
    // The request and its audit must keep the same member if a binding changed.
    if current.principal.member_id != agent.principal.member_id {
        return Err(CoreError::Forbidden);
    }
    Ok(current.actor)
}

pub(crate) async fn require_current_agent_reader(
    connection: &mut PgConnection,
    agent: &ResolvedAgent,
) -> Result<Actor> {
    let actor = current_agent_actor(connection, agent).await?;
    let workspace = Resource {
        workspace_id: Some(actor.workspace_id.clone()),
        ..Resource::default()
    };
    if !can(Some(&actor), Action::WorkspaceRead, &workspace) {
        return Err(CoreError::Forbidden);
    }
    Ok(actor)
}

async fn resolve_agent_workspace_in<'e>(
    connection: impl Executor<'e, Database = Postgres>,
    bearer: &AgentPrincipal,
    requested_workspace: Option<&str>,
) -> Result<ResolvedAgent> {
    let raw_workspace = requested_workspace.unwrap_or(&bearer.workspace_id);
    let workspace_id = workspace_uuid(raw_workspace)?;
    // Organization policy is materialized by Node; only an active stored binding authorizes a personal token.
    let row = sqlx::query!(
            r#"WITH access AS (
                   SELECT CASE WHEN t.oauth_client_id IS NULL THEN binding.member_id ELSE t.member_id END AS member_id,
                          CASE WHEN t.oauth_client_id IS NULL THEN binding.scopes ELSE t.scopes END AS scopes
                   FROM agent_tokens t
                   JOIN workspaces w ON w.id = $2 AND w.archived_at IS NULL
                   LEFT JOIN agent_token_workspaces binding
                     ON binding.token_id = t.id AND binding.workspace_id = w.id AND binding.revoked_at IS NULL
                   WHERE t.id = $1 AND t.revoked_at IS NULL AND (t.expires_at IS NULL OR t.expires_at > now())
                     AND (t.oauth_client_id IS NULL OR t.workspace_id::text = $3)
               )
               SELECT m.id, m.name, m.role::text AS "role!", access.scopes AS "scopes!",
                      coalesce(p.review_policy::text, 'always_review') AS "review_policy!",
                      coalesce((SELECT jsonb_agg(jsonb_build_array(capability, decision) ORDER BY capability)
                                FROM agent_permissions WHERE agent_id = m.id), '[]'::jsonb) AS "permissions!",
                      coalesce((SELECT jsonb_agg(jsonb_build_object(
                                    'capability', capability, 'taskId', task_id, 'runId', run_id,
                                    'status', CASE WHEN status = 'allowed' THEN 'allowed' ELSE 'other' END,
                                    'expiresAtMs', floor(extract(epoch FROM expires_at) * 1000)::bigint
                                ) ORDER BY id) FROM grants WHERE agent_id = m.id), '[]'::jsonb) AS "grants!"
               FROM access
               JOIN members m ON m.id = access.member_id AND m.workspace_id = $2 AND m.kind = 'agent'
               LEFT JOIN agent_profiles p ON p.id = m.id"#,
            bearer.token_id,
            workspace_id,
            raw_workspace,
        )
        .fetch_optional(connection)
        .await
        .map_err(database_error)?
        .ok_or(CoreError::Forbidden)?;
    let actor = Actor {
        id: row.id.to_string(),
        name: row.name,
        kind: MemberKind::Agent,
        workspace_id: workspace_id.to_string(),
        role: decode(json!(row.role))?,
        scopes: decode(json!(row.scopes))?,
        permissions: decode(row.permissions)?,
        grants: decode(row.grants)?,
        review_policy: decode(json!(row.review_policy))?,
        ..Actor::default()
    };
    Ok(ResolvedAgent {
        principal: AgentPrincipal {
            token_id: bearer.token_id,
            member_id: row.id,
            workspace_id: raw_workspace.to_owned(),
            scopes: actor.scopes.clone(),
        },
        actor,
    })
}
