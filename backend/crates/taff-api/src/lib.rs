mod agent_memory;
mod agent_operations;
mod appetites;
pub mod audit_map;
mod collections;
mod combined_timeline;
mod cycles;
mod dashboards;
mod fields;
mod goals;
mod hill_points;
mod mcp_read_tools;
mod mcp_upstream;
mod member_capacity;
mod organization_settings;
mod plan_baselines;
mod project_actual;
mod project_health;
mod project_phases;
mod rate_limit;
mod rehearsal;
mod run_reviews;
mod scenarios;
mod task_criteria;
mod task_execution_policy;
mod task_links;
mod teams;
mod time_tracking;
mod timeline;
mod timeline_export;
mod workflow_states;

use axum::{
    Json, Router,
    extract::{FromRequestParts, Path, State, rejection::PathRejection},
    http::{StatusCode, header, request::Parts},
    response::{IntoResponse, Response},
    routing::{any, delete, get, patch, post, put},
};
use base64::{Engine, engine::general_purpose::STANDARD};
use hmac::{Hmac, Mac};
use percent_encoding::percent_decode_str;
use serde_json::json;
use sha2::Sha256;
use std::sync::Arc;
use taff_contract::{AgentCost, rest::get_api_health::Response200};
use taff_db::{CostTarget, Db, Session};
use taff_domain::CoreError;
use uuid::Uuid;

#[derive(Clone)]
pub struct AppState {
    db: Db,
    auth_secret: Arc<[u8]>,
    cookie_name: &'static str,
    auth_origin: String,
    redis: Option<redis::Client>,
    mcp_reads: Option<mcp_read_tools::Settings>,
    mcp_upstream: Option<mcp_upstream::McpUpstream>,
}

impl AppState {
    pub fn new(db: Db, auth_secret: String, auth_url: &url::Url) -> anyhow::Result<Self> {
        anyhow::ensure!(
            auth_secret.len() >= 32,
            "AUTH_SECRET must be at least 32 bytes"
        );
        let cookie_name = match auth_url.scheme() {
            "http" => "better-auth.session_token",
            "https" => "__Secure-better-auth.session_token",
            _ => anyhow::bail!("AUTH_URL must use http or https"),
        };
        Ok(Self {
            db,
            auth_secret: Arc::from(auth_secret.into_bytes()),
            cookie_name,
            auth_origin: auth_url.origin().ascii_serialization(),
            redis: None,
            mcp_reads: None,
            mcp_upstream: None,
        })
    }

    pub fn with_redis(mut self, url: &str) -> anyhow::Result<Self> {
        self.redis =
            Some(redis::Client::open(url).map_err(|_| anyhow::anyhow!("invalid REDIS_URL"))?);
        Ok(self)
    }

    pub fn with_mcp_reads(mut self, token_pepper: String, rate_limit: u64) -> anyhow::Result<Self> {
        anyhow::ensure!(
            token_pepper.len() >= 16 && rate_limit > 0,
            "invalid MCP limiter or token configuration"
        );
        self.mcp_reads = Some(mcp_read_tools::Settings {
            token_pepper: Arc::from(token_pepper),
            rate_limit,
        });
        Ok(self)
    }

    pub fn with_mcp_upstream(mut self, url: &str) -> anyhow::Result<Self> {
        self.mcp_upstream = Some(mcp_upstream::McpUpstream::new(url)?);
        Ok(self)
    }
}

fn verify_cookie(headers: &axum::http::HeaderMap, state: &AppState) -> Option<String> {
    let value = headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|header| header.to_str().ok())
        .flat_map(|header| header.split(';'))
        .filter_map(|pair| pair.split_once('='))
        .find_map(|(name, value)| (name.trim() == state.cookie_name).then_some(value.trim()))?;
    let value = value
        .strip_prefix('"')
        .and_then(|value| value.strip_suffix('"'))
        .unwrap_or(value);
    let decoded = percent_decode_str(value).decode_utf8().ok()?;
    let (token, signature) = decoded.rsplit_once('.')?;
    if token.is_empty() || signature.len() != 44 || !signature.ends_with('=') {
        return None;
    }
    let signature = STANDARD.decode(signature).ok()?;
    let mut hmac = Hmac::<Sha256>::new_from_slice(&state.auth_secret).ok()?;
    hmac.update(token.as_bytes());
    hmac.verify_slice(&signature).ok()?;
    Some(token.to_owned())
}

pub(crate) struct SameOrigin;

impl FromRequestParts<AppState> for SameOrigin {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, ApiError> {
        if let Some(origin) = parts.headers.get(header::ORIGIN)
            && origin != state.auth_origin.as_str()
        {
            return Err(ApiError(CoreError::Forbidden));
        }
        Ok(Self)
    }
}

/// Reads an existing session; the Node API remains the authority for cookies.
pub struct AuthenticatedSession(pub Session);

impl FromRequestParts<AppState> for AuthenticatedSession {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, ApiError> {
        let token =
            verify_cookie(&parts.headers, state).ok_or(ApiError(CoreError::Unauthorized))?;
        let session = state
            .db
            .active_session(&token)
            .await
            .map_err(ApiError)?
            .ok_or(ApiError(CoreError::Unauthorized))?;
        Ok(Self(session))
    }
}

pub struct ApiError(pub CoreError);

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let status =
            StatusCode::from_u16(self.0.status()).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
        (status, Json(json!({ "error": self.0.code() }))).into_response()
    }
}

async fn health() -> Json<Response200> {
    Json(Response200 {
        status: "ok".into(),
    })
}

async fn task_cost(
    State(state): State<AppState>,
    AuthenticatedSession(session): AuthenticatedSession,
    path: Result<Path<Uuid>, PathRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Path(id) = path.map_err(|_| ApiError(CoreError::InvalidInput))?;
    state
        .db
        .agent_cost(&session.user_id, CostTarget::Task(id))
        .await
        .map(cost_response)
        .map_err(ApiError)
}

async fn project_cost(
    State(state): State<AppState>,
    AuthenticatedSession(session): AuthenticatedSession,
    path: Result<Path<Uuid>, PathRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Path(id) = path.map_err(|_| ApiError(CoreError::InvalidInput))?;
    state
        .db
        .agent_cost(&session.user_id, CostTarget::Project(id))
        .await
        .map(cost_response)
        .map_err(ApiError)
}

fn cost_response(cost: AgentCost) -> impl IntoResponse {
    ([(header::CACHE_CONTROL, "private, no-store")], Json(cost))
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/health", get(health))
        .route("/api/admin/audit-map", get(audit_map::map))
        .route(
            "/api/dashboards",
            get(dashboards::list).post(dashboards::create),
        )
        .route(
            "/api/dashboards/{id}",
            patch(dashboards::edit).delete(dashboards::remove),
        )
        .route("/api/dashboards/{id}/data", get(dashboards::data))
        .route(
            "/api/organization-settings/{id}",
            get(organization_settings::get).patch(organization_settings::edit),
        )
        .route(
            "/api/collections",
            get(collections::list).post(collections::create),
        )
        .route(
            "/api/collections/{id}",
            get(collections::get).patch(collections::edit),
        )
        .route(
            "/api/collections/{id}/projects/{project_id}",
            put(collections::add_project).delete(collections::remove_project),
        )
        .route("/api/fields", get(fields::list).post(fields::create))
        .route("/api/fields/values", get(fields::values))
        .route("/api/fields/{id}", get(fields::get).patch(fields::edit))
        .route(
            "/api/fields/{id}/values/{target_id}",
            put(fields::set_value).delete(fields::clear_value),
        )
        .route("/api/goals", get(goals::list).post(goals::create))
        .route("/api/goals/{id}", get(goals::get).patch(goals::edit))
        .route("/api/goals/{id}/links", post(goals::add_link))
        .route(
            "/api/goals/{id}/links/{link_id}",
            delete(goals::remove_link),
        )
        .route(
            "/api/goals/{id}/updates",
            get(goals::updates).post(goals::add_update),
        )
        .route(
            "/api/baselines",
            get(plan_baselines::list).post(plan_baselines::create),
        )
        .route("/api/baselines/{id}", get(plan_baselines::get))
        .route(
            "/api/scenarios",
            get(scenarios::list).post(scenarios::create),
        )
        .route(
            "/api/scenarios/{id}",
            get(scenarios::get).patch(scenarios::edit),
        )
        .route("/api/scenarios/{id}/comparison", get(scenarios::comparison))
        .route("/api/run-reviews", get(run_reviews::list))
        .route(
            "/api/run-reviews/{id}/completion-evidence",
            get(run_reviews::get),
        )
        .route(
            "/api/run-reviews/{id}/retrospectives",
            post(run_reviews::decide),
        )
        .route("/api/timelines", get(combined_timeline::read))
        .route(
            "/api/agent-operations",
            get(agent_operations::read).put(agent_operations::save),
        )
        .route(
            "/api/agent-operations/preview",
            post(agent_operations::preview),
        )
        .route(
            "/api/agent-operations/revisions",
            get(agent_operations::revisions),
        )
        .route(
            "/api/agent-operations/rehearsals",
            get(agent_operations::latest).post(rehearsal::apply),
        )
        .route("/api/capacity", get(member_capacity::read))
        .route(
            "/api/capacity/{member_id}/weeks/{week_start}",
            put(member_capacity::set),
        )
        .route(
            "/api/hill-points",
            get(hill_points::read).post(hill_points::create),
        )
        .route(
            "/api/appetites",
            get(appetites::list).post(appetites::create),
        )
        .route(
            "/api/appetites/{id}",
            get(appetites::get).patch(appetites::edit),
        )
        .route(
            "/api/appetites/{id}/tasks/{task_id}",
            put(appetites::set_task).delete(appetites::remove_task),
        )
        .route("/api/cycles", get(cycles::list).post(cycles::create))
        .route("/api/cycles/{id}", get(cycles::get).patch(cycles::edit))
        .route(
            "/api/cycles/{id}/tasks/{task_id}",
            put(cycles::add_task).delete(cycles::remove_task),
        )
        .route("/api/cycles/{id}/close", post(cycles::close))
        .route(
            "/api/workflow-states",
            get(workflow_states::list).post(workflow_states::create),
        )
        .route(
            "/api/workflow-states/{id}",
            get(workflow_states::get).patch(workflow_states::edit),
        )
        .route(
            "/api/workflow-states/tasks/{task_id}",
            get(workflow_states::task)
                .put(workflow_states::set_task)
                .delete(workflow_states::clear_task),
        )
        .route("/api/teams", get(teams::list).post(teams::create))
        .route("/api/teams/{id}", get(teams::get).patch(teams::edit))
        .route(
            "/api/teams/{id}/members/{member_id}",
            put(teams::add_member).delete(teams::remove_member),
        )
        .route(
            "/api/teams/{id}/projects/{project_id}",
            put(teams::add_project).delete(teams::remove_project),
        )
        .route(
            "/api/agent-memory",
            get(agent_memory::list).post(agent_memory::propose),
        )
        .route(
            "/api/agent-memory/proposals",
            get(agent_memory::proposals).post(agent_memory::scan),
        )
        .route(
            "/api/agent-memory/proposals/{id}/decision",
            post(agent_memory::decide),
        )
        .route(
            "/api/agent-memory/{id}",
            patch(agent_memory::edit).delete(agent_memory::forget),
        )
        .route(
            "/api/agent-memory/{id}/approve",
            post(agent_memory::approve),
        )
        .route("/mcp", any(mcp_upstream::forward))
        .route("/mcp/", any(mcp_upstream::forward))
        .route("/mcp/{*path}", any(mcp_upstream::forward))
        .route("/api/costs/tasks/{id}", get(task_cost))
        .route("/api/costs/projects/{id}", get(project_cost))
        .route("/api/projects/{id}/timeline", get(timeline::timeline))
        .route(
            "/api/workspaces/{id}/view-image",
            get(timeline_export::timeline_image),
        )
        .route("/api/projects/{id}/milestones", get(timeline::milestones))
        .route("/api/projects/{id}/payments", get(timeline::payments))
        .route(
            "/api/costs/projects/{id}/actual",
            get(project_actual::actual),
        )
        .route(
            "/api/costs/projects/{id}/budget",
            post(project_actual::set_budget),
        )
        .route(
            "/api/costs/projects/{id}/margin",
            get(project_actual::margin),
        )
        .route(
            "/api/project-updates",
            get(project_health::list).post(project_health::post),
        )
        .route(
            "/api/task-links",
            get(task_links::list).post(task_links::create),
        )
        .route("/api/task-links/{id}", delete(task_links::remove))
        .route(
            "/api/task-criteria",
            get(task_criteria::list).post(task_criteria::create),
        )
        .route(
            "/api/tasks/{id}/execution-policy",
            get(task_execution_policy::read).put(task_execution_policy::save),
        )
        .route("/api/task-criteria/reorder", post(task_criteria::reorder))
        .route("/api/task-criteria/{id}", patch(task_criteria::edit))
        .route("/api/task-criteria/{id}/check", post(task_criteria::check))
        .route(
            "/api/task-criteria/{id}/uncheck",
            post(task_criteria::uncheck),
        )
        .route(
            "/api/time-entries",
            get(time_tracking::entries).post(time_tracking::create_entry),
        )
        .route(
            "/api/time-entries/{id}",
            patch(time_tracking::edit_entry).delete(time_tracking::delete_entry),
        )
        .route(
            "/api/member-rates",
            get(time_tracking::rates).post(time_tracking::upsert_rate),
        )
        .route(
            "/api/project-phases",
            get(project_phases::list).post(project_phases::create),
        )
        .route("/api/project-phases/{id}", patch(project_phases::edit))
        .fallback(|| async { ApiError(CoreError::NotFound) })
}
