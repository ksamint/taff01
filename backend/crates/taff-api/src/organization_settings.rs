//! Organization settings (spec workspaces.md WS-TZ): the time zone. Anyone in
//! the organization but a guest reads; a human admin writes.
use crate::{ApiError, AppState, AuthenticatedSession, SameOrigin};
use axum::{
    Json,
    extract::{
        Path, State,
        rejection::{JsonRejection, PathRejection},
    },
    http::header,
    response::IntoResponse,
};
use taff_contract::OrganizationSettingsEdit;
use taff_domain::CoreError;
use uuid::Uuid;

fn invalid<T>(_: T) -> ApiError {
    ApiError(CoreError::InvalidInput)
}

pub(crate) async fn get(
    State(state): State<AppState>,
    AuthenticatedSession(session): AuthenticatedSession,
    path: Result<Path<Uuid>, PathRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Path(workspace_id) = path.map_err(invalid)?;
    let settings = state
        .db
        .organization_settings(&session.user_id, workspace_id)
        .await
        .map_err(ApiError)?;
    Ok((
        [(header::CACHE_CONTROL, "private, no-store")],
        Json(settings),
    ))
}

pub(crate) async fn edit(
    State(state): State<AppState>,
    _: SameOrigin,
    AuthenticatedSession(session): AuthenticatedSession,
    path: Result<Path<Uuid>, PathRejection>,
    input: Result<Json<OrganizationSettingsEdit>, JsonRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Path(workspace_id) = path.map_err(invalid)?;
    let Json(input) = input.map_err(invalid)?;
    let settings = state
        .db
        .edit_organization_settings(&session.user_id, workspace_id, input)
        .await
        .map_err(ApiError)?;
    Ok(Json(settings))
}
