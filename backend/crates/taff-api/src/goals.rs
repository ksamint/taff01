//! Goal routes (plan 0005 W3, spec work-structure.md WS-5). The owner and
//! admins write; anyone in the organization but a guest reads. Agents read
//! through `goals.list`.
use crate::{ApiError, AppState, AuthenticatedSession, SameOrigin, dashboards::WorkspaceQuery};
use axum::{
    Json,
    extract::{
        Path, Query, State,
        rejection::{JsonRejection, PathRejection, QueryRejection},
    },
    http::{StatusCode, header},
    response::IntoResponse,
};
use taff_contract::{GoalEdit, GoalInput, GoalLinkInput, GoalUpdateInput};
use taff_domain::CoreError;
use uuid::Uuid;

fn invalid<T>(_: T) -> ApiError {
    ApiError(CoreError::InvalidInput)
}

const PRIVATE: [(header::HeaderName, &str); 1] = [(header::CACHE_CONTROL, "private, no-store")];

pub(crate) async fn list(
    State(state): State<AppState>,
    AuthenticatedSession(session): AuthenticatedSession,
    query: Result<Query<WorkspaceQuery>, QueryRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Query(query) = query.map_err(invalid)?;
    let goals = state
        .db
        .goals(&session.user_id, query.workspace_id)
        .await
        .map_err(ApiError)?;
    Ok((PRIVATE, Json(goals)))
}

pub(crate) async fn create(
    State(state): State<AppState>,
    _: SameOrigin,
    AuthenticatedSession(session): AuthenticatedSession,
    input: Result<Json<GoalInput>, JsonRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Json(input) = input.map_err(invalid)?;
    let goal = state
        .db
        .create_goal(&session.user_id, input)
        .await
        .map_err(ApiError)?;
    Ok((StatusCode::CREATED, Json(goal)))
}

pub(crate) async fn get(
    State(state): State<AppState>,
    AuthenticatedSession(session): AuthenticatedSession,
    path: Result<Path<Uuid>, PathRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Path(id) = path.map_err(invalid)?;
    let goal = state
        .db
        .goal(&session.user_id, id)
        .await
        .map_err(ApiError)?;
    Ok((PRIVATE, Json(goal)))
}

pub(crate) async fn edit(
    State(state): State<AppState>,
    _: SameOrigin,
    AuthenticatedSession(session): AuthenticatedSession,
    path: Result<Path<Uuid>, PathRejection>,
    input: Result<Json<GoalEdit>, JsonRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Path(id) = path.map_err(invalid)?;
    let Json(input) = input.map_err(invalid)?;
    let goal = state
        .db
        .edit_goal(&session.user_id, id, input)
        .await
        .map_err(ApiError)?;
    Ok(Json(goal))
}

pub(crate) async fn add_link(
    State(state): State<AppState>,
    _: SameOrigin,
    AuthenticatedSession(session): AuthenticatedSession,
    path: Result<Path<Uuid>, PathRejection>,
    input: Result<Json<GoalLinkInput>, JsonRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Path(id) = path.map_err(invalid)?;
    let Json(input) = input.map_err(invalid)?;
    let goal = state
        .db
        .add_goal_link(&session.user_id, id, input)
        .await
        .map_err(ApiError)?;
    Ok(Json(goal))
}

pub(crate) async fn remove_link(
    State(state): State<AppState>,
    _: SameOrigin,
    AuthenticatedSession(session): AuthenticatedSession,
    path: Result<Path<(Uuid, Uuid)>, PathRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Path((id, link)) = path.map_err(invalid)?;
    let goal = state
        .db
        .remove_goal_link(&session.user_id, id, link)
        .await
        .map_err(ApiError)?;
    Ok(Json(goal))
}

pub(crate) async fn updates(
    State(state): State<AppState>,
    AuthenticatedSession(session): AuthenticatedSession,
    path: Result<Path<Uuid>, PathRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Path(id) = path.map_err(invalid)?;
    let updates = state
        .db
        .goal_updates(&session.user_id, id)
        .await
        .map_err(ApiError)?;
    Ok((PRIVATE, Json(updates)))
}

pub(crate) async fn add_update(
    State(state): State<AppState>,
    _: SameOrigin,
    AuthenticatedSession(session): AuthenticatedSession,
    path: Result<Path<Uuid>, PathRejection>,
    input: Result<Json<GoalUpdateInput>, JsonRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Path(id) = path.map_err(invalid)?;
    let Json(input) = input.map_err(invalid)?;
    let goal = state
        .db
        .add_goal_update(&session.user_id, id, input)
        .await
        .map_err(ApiError)?;
    Ok((StatusCode::CREATED, Json(goal)))
}
