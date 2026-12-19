//! Combined timeline route (plan 0005 T2, spec planning-time.md PT-2): one
//! read-only Gantt over chosen projects, a team or a collection. Agents read
//! through `timelines.read`.
use crate::{ApiError, AppState, AuthenticatedSession};
use axum::{
    Json,
    extract::{Query, State, rejection::QueryRejection},
    http::header,
    response::IntoResponse,
};
use serde::Deserialize;
use serde_json::Value;
use taff_db::{TIMELINE_PROJECT_LIMIT, TimelineSelection};
use taff_domain::CoreError;
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct TimelineQuery {
    workspace_id: Uuid,
    /// Comma-separated project ids.
    project_ids: Option<String>,
    team_id: Option<Uuid>,
    collection_id: Option<Uuid>,
}

/// Exactly one of a project list, a team or a collection.
pub(crate) fn selection(
    project_ids: Option<Vec<Uuid>>,
    team_id: Option<Uuid>,
    collection_id: Option<Uuid>,
) -> Result<TimelineSelection, CoreError> {
    match (project_ids, team_id, collection_id) {
        (Some(ids), None, None) if (1..=TIMELINE_PROJECT_LIMIT).contains(&ids.len()) => {
            Ok(TimelineSelection::Projects(ids))
        }
        (None, Some(team), None) => Ok(TimelineSelection::Team(team)),
        (None, None, Some(collection)) => Ok(TimelineSelection::Collection(collection)),
        _ => Err(CoreError::InvalidInput),
    }
}

/// The selection an agent's `timelines.read` arguments name.
pub(crate) fn agent_selection(args: &Value) -> Result<TimelineSelection, CoreError> {
    let one = |key: &str| -> Result<Option<Uuid>, CoreError> {
        match args[key].as_str() {
            None => Ok(None),
            Some(raw) => Uuid::parse_str(raw)
                .map(Some)
                .map_err(|_| CoreError::InvalidInput),
        }
    };
    let projects = match args["projectIds"].as_array() {
        None => None,
        Some(ids) => Some(
            ids.iter()
                .map(|id| {
                    id.as_str()
                        .and_then(|raw| Uuid::parse_str(raw).ok())
                        .ok_or(CoreError::InvalidInput)
                })
                .collect::<Result<Vec<_>, _>>()?,
        ),
    };
    selection(projects, one("teamId")?, one("collectionId")?)
}

pub(crate) async fn read(
    State(state): State<AppState>,
    AuthenticatedSession(session): AuthenticatedSession,
    query: Result<Query<TimelineQuery>, QueryRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Query(query) = query.map_err(|_| ApiError(CoreError::InvalidInput))?;
    let projects = query
        .project_ids
        .map(|raw| {
            raw.split(',')
                .map(|id| Uuid::parse_str(id.trim()))
                .collect::<Result<Vec<_>, _>>()
        })
        .transpose()
        .map_err(|_| ApiError(CoreError::InvalidInput))?;
    let selection = selection(projects, query.team_id, query.collection_id).map_err(ApiError)?;
    let timeline = state
        .db
        .combined_timeline(&session.user_id, query.workspace_id, selection)
        .await
        .map_err(ApiError)?;
    Ok((
        [(header::CACHE_CONTROL, "private, no-store")],
        Json(timeline),
    ))
}
