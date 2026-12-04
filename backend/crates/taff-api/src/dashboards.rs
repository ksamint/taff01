//! Dashboard routes (plan 0006 G5, spec projects.md PR-DB). People only: an
//! agent already has the per-project reads a dashboard is made of.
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
use taff_contract::{DashboardEdit, DashboardInput};
use taff_domain::CoreError;
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct WorkspaceQuery {
    pub(crate) workspace_id: Uuid,
}

fn dashboard_id(path: Result<Path<Uuid>, PathRejection>) -> Result<Uuid, ApiError> {
    path.map(|Path(id)| id)
        .map_err(|_| ApiError(CoreError::InvalidInput))
}

pub(crate) async fn list(
    State(state): State<AppState>,
    AuthenticatedSession(session): AuthenticatedSession,
    query: Result<Query<WorkspaceQuery>, QueryRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Query(query) = query.map_err(|_| ApiError(CoreError::InvalidInput))?;
    let dashboards = state
        .db
        .dashboards(&session.user_id, query.workspace_id)
        .await
        .map_err(ApiError)?;
    Ok((
        [(header::CACHE_CONTROL, "private, no-store")],
        Json(dashboards),
    ))
}

pub(crate) async fn create(
    State(state): State<AppState>,
    _: SameOrigin,
    AuthenticatedSession(session): AuthenticatedSession,
    input: Result<Json<DashboardInput>, JsonRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Json(input) = input.map_err(|_| ApiError(CoreError::InvalidInput))?;
    let dashboard = state
        .db
        .create_dashboard(&session.user_id, input)
        .await
        .map_err(ApiError)?;
    Ok((StatusCode::CREATED, Json(dashboard)))
}

pub(crate) async fn edit(
    State(state): State<AppState>,
    _: SameOrigin,
    AuthenticatedSession(session): AuthenticatedSession,
    path: Result<Path<Uuid>, PathRejection>,
    input: Result<Json<DashboardEdit>, JsonRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let id = dashboard_id(path)?;
    let Json(input) = input.map_err(|_| ApiError(CoreError::InvalidInput))?;
    let dashboard = state
        .db
        .edit_dashboard(&session.user_id, id, input)
        .await
        .map_err(ApiError)?;
    Ok(Json(dashboard))
}

pub(crate) async fn remove(
    State(state): State<AppState>,
    _: SameOrigin,
    AuthenticatedSession(session): AuthenticatedSession,
    path: Result<Path<Uuid>, PathRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let id = dashboard_id(path)?;
    state
        .db
        .delete_dashboard(&session.user_id, id)
        .await
        .map_err(ApiError)?;
    Ok(StatusCode::NO_CONTENT)
}

pub(crate) async fn data(
    State(state): State<AppState>,
    AuthenticatedSession(session): AuthenticatedSession,
    path: Result<Path<Uuid>, PathRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let id = dashboard_id(path)?;
    let data = state
        .db
        .dashboard_data(&session.user_id, id)
        .await
        .map_err(ApiError)?;
    Ok(([(header::CACHE_CONTROL, "private, no-store")], Json(data)))
}
