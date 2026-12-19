//! Hill position routes (plan 0005 T5, spec planning-time.md PT-5). Whoever
//! may read a project's timeline reads its hill; a phase's editors and a
//! parent task's editors append points. Agents read through
//! `projects.hill.list`.
use crate::{ApiError, AppState, AuthenticatedSession, SameOrigin};
use axum::{
    Json,
    extract::{
        Query, State,
        rejection::{JsonRejection, QueryRejection},
    },
    http::{StatusCode, header},
    response::{IntoResponse, Response},
};
use serde::Deserialize;
use taff_contract::HillMove;
use taff_domain::CoreError;
use uuid::Uuid;

fn invalid<T>(_: T) -> ApiError {
    ApiError(CoreError::InvalidInput)
}

const PRIVATE: [(header::HeaderName, &str); 1] = [(header::CACHE_CONTROL, "private, no-store")];

/// Exactly one of the three: a project's whole hill, or one target.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct HillQuery {
    project_id: Option<Uuid>,
    phase_id: Option<Uuid>,
    task_id: Option<Uuid>,
}

pub(crate) async fn read(
    State(state): State<AppState>,
    AuthenticatedSession(session): AuthenticatedSession,
    query: Result<Query<HillQuery>, QueryRejection>,
) -> Result<Response, ApiError> {
    let Query(query) = query.map_err(invalid)?;
    match (query.project_id, query.phase_id, query.task_id) {
        (Some(project), None, None) => {
            let hill = state
                .db
                .project_hill(&session.user_id, project)
                .await
                .map_err(ApiError)?;
            Ok((PRIVATE, Json(hill)).into_response())
        }
        (None, phase, task) => {
            let target = state
                .db
                .hill_target(&session.user_id, phase, task)
                .await
                .map_err(ApiError)?;
            Ok((PRIVATE, Json(target)).into_response())
        }
        _ => Err(ApiError(CoreError::InvalidInput)),
    }
}

pub(crate) async fn create(
    State(state): State<AppState>,
    _: SameOrigin,
    AuthenticatedSession(session): AuthenticatedSession,
    input: Result<Json<HillMove>, JsonRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Json(input) = input.map_err(invalid)?;
    let target = state
        .db
        .move_hill_point(&session.user_id, input)
        .await
        .map_err(ApiError)?;
    Ok((StatusCode::CREATED, Json(target)))
}
