//! Team routes (plan 0005 W1, spec work-structure.md WS-3). Admins write; anyone
//! in the organization but a guest reads. Agents read through `teams.list`.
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
use taff_contract::{TeamEdit, TeamInput};
use taff_domain::CoreError;
use uuid::Uuid;

fn invalid<T>(_: T) -> ApiError {
    ApiError(CoreError::InvalidInput)
}

pub(crate) async fn list(
    State(state): State<AppState>,
    AuthenticatedSession(session): AuthenticatedSession,
    query: Result<Query<WorkspaceQuery>, QueryRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Query(query) = query.map_err(invalid)?;
    let teams = state
        .db
        .teams(&session.user_id, query.workspace_id)
        .await
        .map_err(ApiError)?;
    Ok(([(header::CACHE_CONTROL, "private, no-store")], Json(teams)))
}

pub(crate) async fn create(
    State(state): State<AppState>,
    _: SameOrigin,
    AuthenticatedSession(session): AuthenticatedSession,
    input: Result<Json<TeamInput>, JsonRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Json(input) = input.map_err(invalid)?;
    let team = state
        .db
        .create_team(&session.user_id, input)
        .await
        .map_err(ApiError)?;
    Ok((StatusCode::CREATED, Json(team)))
}

pub(crate) async fn get(
    State(state): State<AppState>,
    AuthenticatedSession(session): AuthenticatedSession,
    path: Result<Path<Uuid>, PathRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Path(id) = path.map_err(invalid)?;
    let team = state
        .db
        .team(&session.user_id, id)
        .await
        .map_err(ApiError)?;
    Ok(([(header::CACHE_CONTROL, "private, no-store")], Json(team)))
}

pub(crate) async fn edit(
    State(state): State<AppState>,
    _: SameOrigin,
    AuthenticatedSession(session): AuthenticatedSession,
    path: Result<Path<Uuid>, PathRejection>,
    input: Result<Json<TeamEdit>, JsonRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Path(id) = path.map_err(invalid)?;
    let Json(input) = input.map_err(invalid)?;
    let team = state
        .db
        .edit_team(&session.user_id, id, input)
        .await
        .map_err(ApiError)?;
    Ok(Json(team))
}

pub(crate) async fn add_member(
    State(state): State<AppState>,
    _: SameOrigin,
    AuthenticatedSession(session): AuthenticatedSession,
    path: Result<Path<(Uuid, Uuid)>, PathRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Path((team, member)) = path.map_err(invalid)?;
    let team = state
        .db
        .add_team_member(&session.user_id, team, member)
        .await
        .map_err(ApiError)?;
    Ok(Json(team))
}

pub(crate) async fn remove_member(
    State(state): State<AppState>,
    _: SameOrigin,
    AuthenticatedSession(session): AuthenticatedSession,
    path: Result<Path<(Uuid, Uuid)>, PathRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Path((team, member)) = path.map_err(invalid)?;
    let team = state
        .db
        .remove_team_member(&session.user_id, team, member)
        .await
        .map_err(ApiError)?;
    Ok(Json(team))
}

pub(crate) async fn add_project(
    State(state): State<AppState>,
    _: SameOrigin,
    AuthenticatedSession(session): AuthenticatedSession,
    path: Result<Path<(Uuid, Uuid)>, PathRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Path((team, project)) = path.map_err(invalid)?;
    let team = state
        .db
        .add_team_project(&session.user_id, team, project)
        .await
        .map_err(ApiError)?;
    Ok(Json(team))
}

pub(crate) async fn remove_project(
    State(state): State<AppState>,
    _: SameOrigin,
    AuthenticatedSession(session): AuthenticatedSession,
    path: Result<Path<(Uuid, Uuid)>, PathRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Path((team, project)) = path.map_err(invalid)?;
    let team = state
        .db
        .remove_team_project(&session.user_id, team, project)
        .await
        .map_err(ApiError)?;
    Ok(Json(team))
}
