use crate::{ApiError, AppState, AuthenticatedSession, SameOrigin};
use axum::{
    Json,
    extract::{
        Query, State,
        rejection::{JsonRejection, QueryRejection},
    },
    http::header,
    response::IntoResponse,
};
use serde::Deserialize;
use taff_db::agent_operations::{PreviewInput, SaveOperations};
use taff_domain::CoreError;
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Scope {
    workspace_id: Uuid,
}

fn invalid<T>(_: T) -> ApiError {
    ApiError(CoreError::InvalidInput)
}
const PRIVATE: [(header::HeaderName, &str); 1] = [(header::CACHE_CONTROL, "private, no-store")];

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct History {
    workspace_id: Uuid,
    agent_id: Uuid,
    before: i32,
}

pub(crate) async fn revisions(
    State(state): State<AppState>,
    AuthenticatedSession(session): AuthenticatedSession,
    query: Result<Query<History>, QueryRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Query(q) = query.map_err(invalid)?;
    let rows = state
        .db
        .revisions(&session.user_id, q.workspace_id, q.agent_id, q.before)
        .await
        .map_err(ApiError)?;
    Ok((PRIVATE, Json(rows)))
}

pub(crate) async fn latest(
    State(state): State<AppState>,
    AuthenticatedSession(session): AuthenticatedSession,
    query: Result<Query<Scope>, QueryRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Query(q) = query.map_err(invalid)?;
    let row = state
        .db
        .last_rehearsal(&session.user_id, q.workspace_id)
        .await
        .map_err(ApiError)?;
    Ok((PRIVATE, Json(row)))
}

pub(crate) async fn read(
    State(state): State<AppState>,
    AuthenticatedSession(session): AuthenticatedSession,
    query: Result<Query<Scope>, QueryRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Query(q) = query.map_err(invalid)?;
    let view = state
        .db
        .operations(&session.user_id, q.workspace_id)
        .await
        .map_err(ApiError)?;
    Ok((PRIVATE, Json(view)))
}
pub(crate) async fn save(
    State(state): State<AppState>,
    _: SameOrigin,
    AuthenticatedSession(session): AuthenticatedSession,
    body: Result<Json<SaveOperations>, JsonRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Json(q) = body.map_err(invalid)?;
    let view = state
        .db
        .save_operations(&session.user_id, q)
        .await
        .map_err(ApiError)?;
    Ok((PRIVATE, Json(view)))
}
pub(crate) async fn preview(
    State(state): State<AppState>,
    _: SameOrigin,
    AuthenticatedSession(session): AuthenticatedSession,
    body: Result<Json<PreviewInput>, JsonRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Json(q) = body.map_err(invalid)?;
    let view = state
        .db
        .preview_operations(&session.user_id, q)
        .await
        .map_err(ApiError)?;
    Ok((PRIVATE, Json(view)))
}
