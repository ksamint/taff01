//! Collection routes (plan 0005 W2, spec work-structure.md WS-4). Admins and a
//! collection's lead write; anyone in the organization but a guest reads.
//! Agents read through `collections.list`.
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
use taff_contract::{CollectionEdit, CollectionInput};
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
    let collections = state
        .db
        .collections(&session.user_id, query.workspace_id)
        .await
        .map_err(ApiError)?;
    Ok((
        [(header::CACHE_CONTROL, "private, no-store")],
        Json(collections),
    ))
}

pub(crate) async fn create(
    State(state): State<AppState>,
    _: SameOrigin,
    AuthenticatedSession(session): AuthenticatedSession,
    input: Result<Json<CollectionInput>, JsonRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Json(input) = input.map_err(invalid)?;
    let collection = state
        .db
        .create_collection(&session.user_id, input)
        .await
        .map_err(ApiError)?;
    Ok((StatusCode::CREATED, Json(collection)))
}

pub(crate) async fn get(
    State(state): State<AppState>,
    AuthenticatedSession(session): AuthenticatedSession,
    path: Result<Path<Uuid>, PathRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Path(id) = path.map_err(invalid)?;
    let collection = state
        .db
        .collection(&session.user_id, id)
        .await
        .map_err(ApiError)?;
    Ok((
        [(header::CACHE_CONTROL, "private, no-store")],
        Json(collection),
    ))
}

pub(crate) async fn edit(
    State(state): State<AppState>,
    _: SameOrigin,
    AuthenticatedSession(session): AuthenticatedSession,
    path: Result<Path<Uuid>, PathRejection>,
    input: Result<Json<CollectionEdit>, JsonRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Path(id) = path.map_err(invalid)?;
    let Json(input) = input.map_err(invalid)?;
    let collection = state
        .db
        .edit_collection(&session.user_id, id, input)
        .await
        .map_err(ApiError)?;
    Ok(Json(collection))
}

pub(crate) async fn add_project(
    State(state): State<AppState>,
    _: SameOrigin,
    AuthenticatedSession(session): AuthenticatedSession,
    path: Result<Path<(Uuid, Uuid)>, PathRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Path((collection, project)) = path.map_err(invalid)?;
    let collection = state
        .db
        .add_collection_project(&session.user_id, collection, project)
        .await
        .map_err(ApiError)?;
    Ok(Json(collection))
}

pub(crate) async fn remove_project(
    State(state): State<AppState>,
    _: SameOrigin,
    AuthenticatedSession(session): AuthenticatedSession,
    path: Result<Path<(Uuid, Uuid)>, PathRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Path((collection, project)) = path.map_err(invalid)?;
    let collection = state
        .db
        .remove_collection_project(&session.user_id, collection, project)
        .await
        .map_err(ApiError)?;
    Ok(Json(collection))
}
