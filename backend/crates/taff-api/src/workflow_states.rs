//! Named state routes (plan 0005 E2, spec workflow.md WF-2). Admins and team
//! leads keep ordered labels inside the four statuses; people who may edit a
//! task give it one; anyone in the organization but a guest reads them.
//! Agents read a project's states through `projects.states.list`.
use crate::{ApiError, AppState, AuthenticatedSession, SameOrigin};
use axum::{
    Json,
    extract::{
        Path, Query, State,
        rejection::{JsonRejection, PathRejection, QueryRejection},
    },
    http::{StatusCode, header},
    response::IntoResponse,
};
use serde::Deserialize;
use taff_contract::{TaskStateInput, WorkflowStateEdit, WorkflowStateInput};
use taff_domain::CoreError;
use uuid::Uuid;

fn invalid<T>(_: T) -> ApiError {
    ApiError(CoreError::InvalidInput)
}

const PRIVATE: [(header::HeaderName, &str); 1] = [(header::CACHE_CONTROL, "private, no-store")];

/// Exactly one of the two.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ScopeQuery {
    team_id: Option<Uuid>,
    project_id: Option<Uuid>,
}

pub(crate) async fn list(
    State(state): State<AppState>,
    AuthenticatedSession(session): AuthenticatedSession,
    query: Result<Query<ScopeQuery>, QueryRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Query(query) = query.map_err(invalid)?;
    let states = state
        .db
        .scope_states(&session.user_id, query.team_id, query.project_id)
        .await
        .map_err(ApiError)?;
    Ok((PRIVATE, Json(states)))
}

pub(crate) async fn create(
    State(state): State<AppState>,
    _: SameOrigin,
    AuthenticatedSession(session): AuthenticatedSession,
    input: Result<Json<WorkflowStateInput>, JsonRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Json(input) = input.map_err(invalid)?;
    let created = state
        .db
        .create_workflow_state(&session.user_id, input)
        .await
        .map_err(ApiError)?;
    Ok((StatusCode::CREATED, Json(created)))
}

pub(crate) async fn get(
    State(state): State<AppState>,
    AuthenticatedSession(session): AuthenticatedSession,
    path: Result<Path<Uuid>, PathRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Path(id) = path.map_err(invalid)?;
    let found = state
        .db
        .workflow_state(&session.user_id, id)
        .await
        .map_err(ApiError)?;
    Ok((PRIVATE, Json(found)))
}

pub(crate) async fn edit(
    State(state): State<AppState>,
    _: SameOrigin,
    AuthenticatedSession(session): AuthenticatedSession,
    path: Result<Path<Uuid>, PathRejection>,
    input: Result<Json<WorkflowStateEdit>, JsonRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Path(id) = path.map_err(invalid)?;
    let Json(input) = input.map_err(invalid)?;
    let edited = state
        .db
        .edit_workflow_state(&session.user_id, id, input)
        .await
        .map_err(ApiError)?;
    Ok(Json(edited))
}

pub(crate) async fn task(
    State(state): State<AppState>,
    AuthenticatedSession(session): AuthenticatedSession,
    path: Result<Path<Uuid>, PathRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Path(task_id) = path.map_err(invalid)?;
    let view = state
        .db
        .task_state(&session.user_id, task_id)
        .await
        .map_err(ApiError)?;
    Ok((PRIVATE, Json(view)))
}

pub(crate) async fn set_task(
    State(state): State<AppState>,
    _: SameOrigin,
    AuthenticatedSession(session): AuthenticatedSession,
    path: Result<Path<Uuid>, PathRejection>,
    input: Result<Json<TaskStateInput>, JsonRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Path(task_id) = path.map_err(invalid)?;
    let Json(input) = input.map_err(invalid)?;
    let view = state
        .db
        .set_task_state(&session.user_id, task_id, input.state_id)
        .await
        .map_err(ApiError)?;
    Ok(Json(view))
}

pub(crate) async fn clear_task(
    State(state): State<AppState>,
    _: SameOrigin,
    AuthenticatedSession(session): AuthenticatedSession,
    path: Result<Path<Uuid>, PathRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Path(task_id) = path.map_err(invalid)?;
    state
        .db
        .clear_task_state(&session.user_id, task_id)
        .await
        .map_err(ApiError)?;
    Ok(StatusCode::NO_CONTENT)
}
