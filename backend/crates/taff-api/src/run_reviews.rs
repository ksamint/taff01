//! Human session routes. The historical decision is separate from a live review.
use crate::{ApiError, AppState, AuthenticatedSession, SameOrigin};
use axum::{
    Json,
    extract::{
        Path, Query, State,
        rejection::{JsonRejection, PathRejection, QueryRejection},
    },
    http::header,
    response::IntoResponse,
};
use serde::Deserialize;
use taff_db::run_reviews::Retrospective;
use taff_domain::CoreError;
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Agent {
    agent_id: Uuid,
}

const PRIVATE: [(header::HeaderName, &str); 1] = [(header::CACHE_CONTROL, "private, no-store")];

fn invalid<T>(_: T) -> ApiError {
    ApiError(CoreError::InvalidInput)
}

pub(crate) async fn list(
    State(state): State<AppState>,
    AuthenticatedSession(s): AuthenticatedSession,
    q: Result<Query<Agent>, QueryRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Query(query) = q.map_err(invalid)?;
    Ok((
        PRIVATE,
        Json(
            state
                .db
                .run_completions(&s.user_id, Some(query.agent_id), None)
                .await
                .map_err(ApiError)?,
        ),
    ))
}

pub(crate) async fn get(
    State(state): State<AppState>,
    AuthenticatedSession(s): AuthenticatedSession,
    path: Result<Path<Uuid>, PathRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Path(id) = path.map_err(invalid)?;
    Ok((
        PRIVATE,
        Json(
            state
                .db
                .run_completions(&s.user_id, None, Some(id))
                .await
                .map_err(ApiError)?
                .pop()
                .ok_or(ApiError(CoreError::NotFound))?,
        ),
    ))
}

pub(crate) async fn decide(
    State(state): State<AppState>,
    _: SameOrigin,
    AuthenticatedSession(s): AuthenticatedSession,
    path: Result<Path<Uuid>, PathRejection>,
    input: Result<Json<Retrospective>, JsonRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Path(id) = path.map_err(invalid)?;
    let Json(input) = input.map_err(invalid)?;
    Ok((
        PRIVATE,
        Json(
            state
                .db
                .review_history(&s.user_id, id, input)
                .await
                .map_err(ApiError)?,
        ),
    ))
}
