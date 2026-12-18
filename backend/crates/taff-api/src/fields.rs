//! Custom field routes (plan 0005 W6, spec work-structure.md WS-8). Admins
//! define fields; people who may edit a task or manage a project set its
//! values; anyone in the organization but a guest reads them. Agents read
//! through `tasks.fields.list` and `projects.fields.list`.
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
use serde::Deserialize;
use taff_contract::{FieldDefinitionEdit, FieldDefinitionInput, FieldTarget, FieldValueInput};
use taff_domain::CoreError;
use uuid::Uuid;

fn invalid<T>(_: T) -> ApiError {
    ApiError(CoreError::InvalidInput)
}

const PRIVATE: [(header::HeaderName, &str); 1] = [(header::CACHE_CONTROL, "private, no-store")];

/// Exactly one of the two.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct TargetQuery {
    task_id: Option<Uuid>,
    project_id: Option<Uuid>,
}

pub(crate) async fn list(
    State(state): State<AppState>,
    AuthenticatedSession(session): AuthenticatedSession,
    query: Result<Query<WorkspaceQuery>, QueryRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Query(query) = query.map_err(invalid)?;
    let fields = state
        .db
        .fields(&session.user_id, query.workspace_id)
        .await
        .map_err(ApiError)?;
    Ok((PRIVATE, Json(fields)))
}

pub(crate) async fn create(
    State(state): State<AppState>,
    _: SameOrigin,
    AuthenticatedSession(session): AuthenticatedSession,
    input: Result<Json<FieldDefinitionInput>, JsonRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Json(input) = input.map_err(invalid)?;
    let field = state
        .db
        .create_field(&session.user_id, input)
        .await
        .map_err(ApiError)?;
    Ok((StatusCode::CREATED, Json(field)))
}

pub(crate) async fn get(
    State(state): State<AppState>,
    AuthenticatedSession(session): AuthenticatedSession,
    path: Result<Path<Uuid>, PathRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Path(id) = path.map_err(invalid)?;
    let field = state
        .db
        .field(&session.user_id, id)
        .await
        .map_err(ApiError)?;
    Ok((PRIVATE, Json(field)))
}

pub(crate) async fn edit(
    State(state): State<AppState>,
    _: SameOrigin,
    AuthenticatedSession(session): AuthenticatedSession,
    path: Result<Path<Uuid>, PathRejection>,
    input: Result<Json<FieldDefinitionEdit>, JsonRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Path(id) = path.map_err(invalid)?;
    let Json(input) = input.map_err(invalid)?;
    let field = state
        .db
        .edit_field(&session.user_id, id, input)
        .await
        .map_err(ApiError)?;
    Ok(Json(field))
}

pub(crate) async fn values(
    State(state): State<AppState>,
    AuthenticatedSession(session): AuthenticatedSession,
    query: Result<Query<TargetQuery>, QueryRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Query(query) = query.map_err(invalid)?;
    let (target, id) = match (query.task_id, query.project_id) {
        (Some(id), None) => (FieldTarget::Task, id),
        (None, Some(id)) => (FieldTarget::Project, id),
        _ => return Err(ApiError(CoreError::InvalidInput)),
    };
    let fields = state
        .db
        .target_fields(&session.user_id, target, id)
        .await
        .map_err(ApiError)?;
    Ok((PRIVATE, Json(fields)))
}

pub(crate) async fn set_value(
    State(state): State<AppState>,
    _: SameOrigin,
    AuthenticatedSession(session): AuthenticatedSession,
    path: Result<Path<(Uuid, Uuid)>, PathRejection>,
    input: Result<Json<FieldValueInput>, JsonRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Path((id, target)) = path.map_err(invalid)?;
    let Json(input) = input.map_err(invalid)?;
    let value = state
        .db
        .set_field_value(&session.user_id, id, target, input.value)
        .await
        .map_err(ApiError)?;
    Ok(Json(value))
}

pub(crate) async fn clear_value(
    State(state): State<AppState>,
    _: SameOrigin,
    AuthenticatedSession(session): AuthenticatedSession,
    path: Result<Path<(Uuid, Uuid)>, PathRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Path((id, target)) = path.map_err(invalid)?;
    state
        .db
        .clear_field_value(&session.user_id, id, target)
        .await
        .map_err(ApiError)?;
    Ok(StatusCode::NO_CONTENT)
}
