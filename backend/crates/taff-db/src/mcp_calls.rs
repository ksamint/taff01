use taff_domain::{AgentPrincipal, CoreError, Result};
use uuid::Uuid;

use crate::{Db, MutationActor, write::database_error};

impl Db {
    pub async fn record_mcp_read(
        &self,
        principal: &AgentPrincipal,
        tool: &str,
        status: &str,
        duration_ms: i32,
    ) -> Result<()> {
        let workspace_id = principal
            .workspace_id
            .parse::<Uuid>()
            .map_err(|_| CoreError::InvalidInput)?;
        let member = sqlx::query_scalar!(
            r#"SELECT CASE WHEN tokens.workspace_id = $2 THEN tokens.member_id
                           ELSE grants.member_id END AS "member_id?"
               FROM agent_tokens tokens
               LEFT JOIN agent_token_workspaces grants
                 ON tokens.oauth_client_id IS NULL AND grants.token_id = tokens.id
                 AND grants.workspace_id = $2
               WHERE tokens.id = $1"#,
            principal.token_id,
            workspace_id,
        )
        .fetch_optional(&self.pool)
        .await
        .map_err(database_error)?
        .flatten()
        .ok_or(CoreError::Forbidden)?;
        self.mutate(MutationActor::Agent(member), async move |connection| {
            sqlx::query!(
                "INSERT INTO mcp_calls (token_id, workspace_id, method, tool, status, duration_ms)
                 VALUES ($1, $2, 'tools/call', $3, $4::text::mcp_call_status, $5)",
                principal.token_id,
                workspace_id,
                tool,
                status,
                duration_ms,
            )
            .execute(connection)
            .await?;
            Ok(())
        })
        .await
    }
}
