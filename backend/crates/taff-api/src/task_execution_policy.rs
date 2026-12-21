//! Session-only task execution previews, with no bearer or MCP write route.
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
use taff_db::task_execution_policy::SaveDraft;
use taff_domain::CoreError;
use uuid::Uuid;

const PRIVATE: [(header::HeaderName, &str); 1] = [(header::CACHE_CONTROL, "private, no-store")];

fn invalid<T>(_: T) -> ApiError {
    ApiError(CoreError::InvalidInput)
}

pub(crate) async fn read(
    State(state): State<AppState>,
    AuthenticatedSession(session): AuthenticatedSession,
    path: Result<Path<Uuid>, PathRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Path(id) = path.map_err(invalid)?;
    let view = state
        .db
        .task_execution_policy(&session.user_id, id)
        .await
        .map_err(ApiError)?;
    Ok((PRIVATE, Json(view)))
}

pub(crate) async fn save(
    State(state): State<AppState>,
    _: SameOrigin,
    AuthenticatedSession(session): AuthenticatedSession,
    path: Result<Path<Uuid>, PathRejection>,
    input: Result<Json<SaveDraft>, JsonRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Path(id) = path.map_err(invalid)?;
    let Json(draft) = input.map_err(invalid)?;
    let view = state
        .db
        .save_task_execution_policy(&session.user_id, id, draft)
        .await
        .map_err(ApiError)?;
    Ok((PRIVATE, Json(view)))
}
