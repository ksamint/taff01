//! Audit mode's map (spec architecture-tooling.md TT-9.12), kept apart from
//! every other route: it reads no organization data, serves bytes compiled
//! into the binary by `pnpm arch:map`, and answers 404 with no body to anyone
//! who is not a system administrator. Normal requests never reach it.
use crate::{ApiError, AppState, AuthenticatedSession};
use axum::{
    extract::State,
    http::{StatusCode, header},
    response::{IntoResponse, Response},
};

pub const MAP: &[u8] = include_bytes!("../assets/audit-map.json");

pub(crate) async fn map(
    State(state): State<AppState>,
    session: Result<AuthenticatedSession, ApiError>,
) -> Response {
    let hidden = || {
        (
            StatusCode::NOT_FOUND,
            [(header::CACHE_CONTROL, "private, no-store")],
        )
            .into_response()
    };
    let Ok(AuthenticatedSession(session)) = session else {
        return hidden();
    };
    match state.db.user(&session.user_id).await {
        Ok(Some(user)) if user.system_admin => (
            [
                (header::CONTENT_TYPE, "application/json"),
                (header::CACHE_CONTROL, "private, no-store"),
            ],
            MAP,
        )
            .into_response(),
        _ => hidden(),
    }
}
