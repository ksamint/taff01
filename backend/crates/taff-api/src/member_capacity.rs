//! Capacity routes (plan 0005 T6, spec planning-time.md PT-6). An admin reads
//! every person's weeks and records available hours; anyone else reads only
//! their own. Agents have no capacity route or tool.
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
use chrono::NaiveDate;
use serde::Deserialize;
use taff_contract::CapacityInput;
use taff_db::CapacityQuery;
use taff_domain::CoreError;
use uuid::Uuid;

fn invalid<T>(_: T) -> ApiError {
    ApiError(CoreError::InvalidInput)
}

const PRIVATE: [(header::HeaderName, &str); 1] = [(header::CACHE_CONTROL, "private, no-store")];

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ReadQuery {
    workspace_id: Uuid,
    from: Option<NaiveDate>,
    weeks: Option<u32>,
    member_id: Option<Uuid>,
}

pub(crate) async fn read(
    State(state): State<AppState>,
    AuthenticatedSession(session): AuthenticatedSession,
    query: Result<Query<ReadQuery>, QueryRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Query(query) = query.map_err(invalid)?;
    let view = state
        .db
        .capacity(
            &session.user_id,
            CapacityQuery {
                workspace_id: query.workspace_id,
                from: query.from,
                weeks: query.weeks,
                member_id: query.member_id,
            },
        )
        .await
        .map_err(ApiError)?;
    Ok((PRIVATE, Json(view)))
}

pub(crate) async fn set(
    State(state): State<AppState>,
    _: SameOrigin,
    AuthenticatedSession(session): AuthenticatedSession,
    path: Result<Path<(Uuid, NaiveDate)>, PathRejection>,
    input: Result<Json<CapacityInput>, JsonRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Path((member, week)) = path.map_err(invalid)?;
    let Json(input) = input.map_err(invalid)?;
    let record = state
        .db
        .set_capacity(&session.user_id, member, week, input)
        .await
        .map_err(ApiError)?;
    Ok(Json(record))
}
