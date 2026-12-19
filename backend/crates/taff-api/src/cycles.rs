//! Cycle routes (plan 0005 T3, spec planning-time.md PT-3). An admin or a
//! member of the team plans its cycles; anyone in the organization but a
//! guest reads them. Agents read through `cycles.list`.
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
use taff_contract::{CycleClose, CycleEdit, CycleInput};
use taff_domain::CoreError;
use uuid::Uuid;

fn invalid<T>(_: T) -> ApiError {
    ApiError(CoreError::InvalidInput)
}

const PRIVATE: [(header::HeaderName, &str); 1] = [(header::CACHE_CONTROL, "private, no-store")];

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct TeamQuery {
    team_id: Uuid,
}

pub(crate) async fn list(
    State(state): State<AppState>,
    AuthenticatedSession(session): AuthenticatedSession,
    query: Result<Query<TeamQuery>, QueryRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Query(query) = query.map_err(invalid)?;
    let cycles = state
        .db
        .team_cycles(&session.user_id, query.team_id)
        .await
        .map_err(ApiError)?;
    Ok((PRIVATE, Json(cycles)))
}

pub(crate) async fn create(
    State(state): State<AppState>,
    _: SameOrigin,
    AuthenticatedSession(session): AuthenticatedSession,
    input: Result<Json<CycleInput>, JsonRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Json(input) = input.map_err(invalid)?;
    let cycle = state
        .db
        .create_cycle(&session.user_id, input)
        .await
        .map_err(ApiError)?;
    Ok((StatusCode::CREATED, Json(cycle)))
}

pub(crate) async fn get(
    State(state): State<AppState>,
    AuthenticatedSession(session): AuthenticatedSession,
    path: Result<Path<Uuid>, PathRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Path(id) = path.map_err(invalid)?;
    let cycle = state
        .db
        .cycle(&session.user_id, id)
        .await
        .map_err(ApiError)?;
    Ok((PRIVATE, Json(cycle)))
}

pub(crate) async fn edit(
    State(state): State<AppState>,
    _: SameOrigin,
    AuthenticatedSession(session): AuthenticatedSession,
    path: Result<Path<Uuid>, PathRejection>,
    input: Result<Json<CycleEdit>, JsonRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Path(id) = path.map_err(invalid)?;
    let Json(input) = input.map_err(invalid)?;
    let cycle = state
        .db
        .edit_cycle(&session.user_id, id, input)
        .await
        .map_err(ApiError)?;
    Ok(Json(cycle))
}

pub(crate) async fn add_task(
    State(state): State<AppState>,
    _: SameOrigin,
    AuthenticatedSession(session): AuthenticatedSession,
    path: Result<Path<(Uuid, Uuid)>, PathRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Path((id, task)) = path.map_err(invalid)?;
    let cycle = state
        .db
        .add_cycle_task(&session.user_id, id, task)
        .await
        .map_err(ApiError)?;
    Ok(Json(cycle))
}

pub(crate) async fn remove_task(
    State(state): State<AppState>,
    _: SameOrigin,
    AuthenticatedSession(session): AuthenticatedSession,
    path: Result<Path<(Uuid, Uuid)>, PathRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Path((id, task)) = path.map_err(invalid)?;
    let cycle = state
        .db
        .remove_cycle_task(&session.user_id, id, task)
        .await
        .map_err(ApiError)?;
    Ok(Json(cycle))
}

pub(crate) async fn close(
    State(state): State<AppState>,
    _: SameOrigin,
    AuthenticatedSession(session): AuthenticatedSession,
    path: Result<Path<Uuid>, PathRejection>,
    input: Result<Json<CycleClose>, JsonRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Path(id) = path.map_err(invalid)?;
    let Json(input) = input.map_err(invalid)?;
    let cycle = state
        .db
        .close_cycle(&session.user_id, id, input)
        .await
        .map_err(ApiError)?;
    Ok(Json(cycle))
}
