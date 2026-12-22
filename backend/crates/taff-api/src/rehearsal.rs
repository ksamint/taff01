use crate::{ApiError, AppState, AuthenticatedSession, SameOrigin};
use axum::{
    Json,
    extract::{State, rejection::JsonRejection},
    http::header,
    response::IntoResponse,
};
use taff_db::rehearsal::Input;
use taff_domain::CoreError;

pub(crate) async fn apply(
    State(state): State<AppState>,
    _: SameOrigin,
    AuthenticatedSession(session): AuthenticatedSession,
    body: Result<Json<Input>, JsonRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Json(input) = body.map_err(|_| ApiError(CoreError::InvalidInput))?;
    let view = state
        .db
        .rehearse(&session.user_id, input)
        .await
        .map_err(ApiError)?;
    Ok(([(header::CACHE_CONTROL, "private, no-store")], Json(view)))
}
