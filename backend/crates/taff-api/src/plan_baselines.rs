//! Saved baseline routes (plan 0005 T1, spec planning-time.md PT-1). The
//! project's lead or an admin saves the Gantt; whoever may read the project's
//! timeline compares a baseline with the live plan. Agents read through
//! `projects.baselines.list`.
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
use taff_contract::PlanBaselineInput;
use taff_domain::CoreError;
use uuid::Uuid;

fn invalid<T>(_: T) -> ApiError {
    ApiError(CoreError::InvalidInput)
}

const PRIVATE: [(header::HeaderName, &str); 1] = [(header::CACHE_CONTROL, "private, no-store")];

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ProjectQuery {
    project_id: Uuid,
}

pub(crate) async fn list(
    State(state): State<AppState>,
    AuthenticatedSession(session): AuthenticatedSession,
    query: Result<Query<ProjectQuery>, QueryRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Query(query) = query.map_err(invalid)?;
    let baselines = state
        .db
        .project_baselines(&session.user_id, query.project_id)
        .await
        .map_err(ApiError)?;
    Ok((PRIVATE, Json(baselines)))
}

pub(crate) async fn create(
    State(state): State<AppState>,
    _: SameOrigin,
    AuthenticatedSession(session): AuthenticatedSession,
    input: Result<Json<PlanBaselineInput>, JsonRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Json(input) = input.map_err(invalid)?;
    let saved = state
        .db
        .save_baseline(&session.user_id, input)
        .await
        .map_err(ApiError)?;
    Ok((StatusCode::CREATED, Json(saved)))
}

pub(crate) async fn get(
    State(state): State<AppState>,
    AuthenticatedSession(session): AuthenticatedSession,
    path: Result<Path<Uuid>, PathRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Path(id) = path.map_err(invalid)?;
    let comparison = state
        .db
        .baseline_comparison(&session.user_id, id)
        .await
        .map_err(ApiError)?;
    Ok((PRIVATE, Json(comparison)))
}
