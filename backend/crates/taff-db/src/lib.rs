mod agent_access;
mod agent_memory;
pub use agent_memory::proposals;
pub mod agent_operations;
mod appetites;
mod collections;
mod combined_timeline;
mod costs;
mod cycles;
mod dashboards;
mod fields;
mod goals;
mod hill_points;
mod mcp_calls;
mod member_capacity;
mod plan_baselines;
mod project_actual;
mod project_health;
mod project_margin;
mod project_phases;
pub mod rehearsal;
pub mod run_reviews;
pub mod scenario_engine;
pub mod scenarios;
mod schema;
pub use combined_timeline::{TIMELINE_PROJECT_LIMIT, TimelineSelection};
pub use costs::CostTarget;
pub use member_capacity::CapacityQuery;
mod organization_settings;
mod task_criteria;
pub mod task_execution_policy;
mod task_links;
mod teams;
mod time_tracking;
mod timeline;
pub use schema::{User, Workspace};
pub use time_tracking::PersonalRecordsScope;
pub use timeline::TimelineExportSnapshot;
mod workflow_states;
mod write;
use taff_domain::{CoreError, Result};
pub use write::{MutationActor, MutationError};

use sqlx::postgres::{PgPool, PgPoolOptions};
use sqlx::{Postgres, Transaction};
use uuid::Uuid;

/// Identity from an unexpired session. The credential itself stays private.
pub struct Session {
    pub id: String,
    pub user_id: String,
    pub expires_at: chrono::DateTime<chrono::Utc>,
}

/// Pool over the existing Taff schema. Mutations use the audited transaction helper.
#[derive(Clone)]
pub struct Db {
    pool: PgPool,
}

impl Db {
    async fn read_snapshot(&self) -> Result<Transaction<'static, Postgres>> {
        self.start_transaction("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY")
            .await
    }

    async fn begin(&self) -> Result<Transaction<'static, Postgres>> {
        self.start_transaction("BEGIN").await
    }

    async fn start_transaction(
        &self,
        statement: &'static str,
    ) -> Result<Transaction<'static, Postgres>> {
        let pool = self.pool.clone();
        // Let SQLx finish BEGIN so cancellation always drops a tracked transaction.
        tokio::spawn(async move { pool.begin_with(statement).await })
            .await
            .map_err(|error| CoreError::Other(error.into()))?
            .map_err(write::database_error)
    }

    /// Connects with a bounded pool and an independent 20 s read deadline.
    /// Node connectDatabase currently bounds its pool to 10 without a statement timeout.
    pub async fn connect(url: &str) -> Result<Self> {
        let pool = PgPoolOptions::new()
            .max_connections(10)
            .after_connect(|conn, _meta| {
                Box::pin(async move {
                    // Default statement deadline (milestone 83); migration and
                    // explicit-URL callers keep their own policy.
                    sqlx::query("SET statement_timeout = 20000")
                        .execute(conn)
                        .await?;
                    Ok(())
                })
            })
            .connect(url)
            .await
            .map_err(|e| CoreError::Other(e.into()))?;
        Ok(Self { pool })
    }

    /// Verifies connectivity; mirrors the API `/api/health` read.
    pub async fn ping(&self) -> Result<()> {
        sqlx::query("SELECT 1")
            .execute(&self.pool)
            .await
            .map_err(|e| CoreError::Other(e.into()))?;
        Ok(())
    }

    /// Looks up a verified cookie token without refreshing or deleting its session.
    pub async fn active_session(&self, token: &str) -> Result<Option<Session>> {
        sqlx::query_as!(
            Session,
            "SELECT id, user_id, expires_at FROM sessions WHERE token = $1 AND expires_at > now()",
            token
        )
        .fetch_optional(&self.pool)
        .await
        .map_err(|error| CoreError::Other(error.into()))
    }

    /// Reads a workspace by id, including archived rows; callers enforce archive visibility.
    pub async fn workspace(&self, id: Uuid) -> Result<Option<Workspace>> {
        let row = sqlx::query_as::<_, Workspace>(
            "SELECT id, name, key, personal_owner_id, ai_enabled, time_zone, seed_key, archived_at, created_at, updated_at \
             FROM workspaces WHERE id = $1",
        )
        .bind(id)
        .fetch_optional(&self.pool)
        .await
        .map_err(|e| CoreError::Other(e.into()))?;
        Ok(row)
    }

    /// Raw read model only; an eventual adapter must perform its normal authorization first.
    pub async fn user(&self, id: &str) -> Result<Option<User>> {
        sqlx::query_as::<_, User>("SELECT id,name,email,email_verified,image,username,system_admin,default_workspace_id,phone_number,phone_number_verified,locale,tz,created_at,updated_at FROM users WHERE id=$1")
            .bind(id).fetch_optional(&self.pool).await.map_err(|error| CoreError::Other(error.into()))
    }

    /// Lists workspace ids (bounded) — used by the migration parity tests to
    /// enumerate the existing seed data without assuming any local ordering.
    pub async fn workspace_ids(&self, limit: i64) -> Result<Vec<Uuid>> {
        let rows: Vec<(Uuid,)> =
            sqlx::query_as("SELECT id FROM workspaces ORDER BY created_at ASC, id ASC LIMIT $1")
                .bind(limit)
                .fetch_all(&self.pool)
                .await
                .map_err(|e| CoreError::Other(e.into()))?;
        Ok(rows.into_iter().map(|(id,)| id).collect())
    }
}
