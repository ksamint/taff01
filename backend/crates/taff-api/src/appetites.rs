//! Appetite and scope routes (plan 0005 T4, spec planning-time.md PT-4). The
//! project's lead or an admin sets an appetite in days for the project or a
//! phase and marks tasks must-have or nice-to-have; whoever may read the
//! project's timeline reads them against the live forecast. Agents read
//! through `projects.appetites.list`.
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
use taff_contract::{AppetiteEdit, AppetiteInput, ScopeInput};
use taff_domain::CoreError;
use uuid::Uuid;

fn invalid<T>(_: T) -> ApiError {
    ApiError(CoreError::InvalidInput)
}

const PRIVATE: [(header::HeaderName, &str); 1] = [(header::CACHE_CONTROL, "private, no-store")];

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ProjectQuery {
    project_id: Uuid,
}

pub(crate) async fn list(
    State(state): State<AppState>,
    AuthenticatedSession(session): AuthenticatedSession,
    query: Result<Query<ProjectQuery>, QueryRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Query(query) = query.map_err(invalid)?;
    let appetites = state
        .db
        .project_appetites(&session.user_id, query.project_id)
        .await
        .map_err(ApiError)?;
    Ok((PRIVATE, Json(appetites)))
}

pub(crate) async fn create(
    State(state): State<AppState>,
    _: SameOrigin,
    AuthenticatedSession(session): AuthenticatedSession,
    input: Result<Json<AppetiteInput>, JsonRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Json(input) = input.map_err(invalid)?;
    let created = state
        .db
        .create_appetite(&session.user_id, input)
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
    let appetite = state
        .db
        .appetite(&session.user_id, id)
        .await
        .map_err(ApiError)?;
    Ok((PRIVATE, Json(appetite)))
}

pub(crate) async fn edit(
    State(state): State<AppState>,
    _: SameOrigin,
    AuthenticatedSession(session): AuthenticatedSession,
    path: Result<Path<Uuid>, PathRejection>,
    input: Result<Json<AppetiteEdit>, JsonRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Path(id) = path.map_err(invalid)?;
    let Json(input) = input.map_err(invalid)?;
    let appetite = state
        .db
        .edit_appetite(&session.user_id, id, input)
        .await
        .map_err(ApiError)?;
    Ok(Json(appetite))
}

pub(crate) async fn set_task(
    State(state): State<AppState>,
    _: SameOrigin,
    AuthenticatedSession(session): AuthenticatedSession,
    path: Result<Path<(Uuid, Uuid)>, PathRejection>,
    input: Result<Json<ScopeInput>, JsonRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Path((id, task)) = path.map_err(invalid)?;
    let Json(input) = input.map_err(invalid)?;
    let appetite = state
        .db
        .set_task_scope(&session.user_id, id, task, input)
        .await
        .map_err(ApiError)?;
    Ok(Json(appetite))
}

pub(crate) async fn remove_task(
    State(state): State<AppState>,
    _: SameOrigin,
    AuthenticatedSession(session): AuthenticatedSession,
    path: Result<Path<(Uuid, Uuid)>, PathRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Path((id, task)) = path.map_err(invalid)?;
    let appetite = state
        .db
        .remove_task_scope(&session.user_id, id, task)
        .await
        .map_err(ApiError)?;
    Ok(Json(appetite))
}
