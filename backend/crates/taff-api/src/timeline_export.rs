use std::{collections::BTreeMap, sync::LazyLock, time::Duration};

use axum::{
    extract::{Path, RawQuery, State, rejection::PathRejection},
    http::{HeaderMap, HeaderValue, header},
    response::{IntoResponse, Response},
};
use chrono::{NaiveDate, Utc};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use taff_db::{Session, TimelineExportSnapshot};
use taff_domain::{CivilDateTime, CoreError, canonical_json};
use taff_render::{TimelineLabels, TimelinePhase, build_timeline_layout, render_timeline};
use uuid::Uuid;

use crate::{ApiError, AppState, AuthenticatedSession, timeline::parse_id};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ExportCopy {
    title: String,
    exported_by: String,
    confidential: String,
    generated: String,
    eyebrow: String,
    today: String,
    more: String,
}

static COPY: LazyLock<BTreeMap<String, ExportCopy>> = LazyLock::new(|| {
    serde_json::from_str(include_str!(
        "../../../../packages/schemas/generated/timeline-export-labels.json"
    ))
    .expect("timeline export labels generated from the web translations")
});

struct Query {
    project_key: String,
    project_id: Uuid,
    locale: String,
    show_critical: bool,
}

fn parse_query(raw: &str) -> Result<Query, ApiError> {
    let mut values = BTreeMap::new();
    for (key, value) in url::form_urlencoded::parse(raw.as_bytes()) {
        if !matches!(
            key.as_ref(),
            "locale" | "view" | "projectId" | "criticalPath"
        ) {
            return Err(ApiError(CoreError::InvalidInput));
        }
        values.entry(key).or_insert(value);
    }
    let locale = values
        .remove("locale")
        .filter(|locale| COPY.contains_key(locale.as_ref()))
        .ok_or(ApiError(CoreError::InvalidInput))?;
    if values.get("view").is_none_or(|view| view != "timeline") {
        return Err(ApiError(CoreError::InvalidInput));
    }
    let project_key = values
        .remove("projectId")
        .ok_or(ApiError(CoreError::InvalidInput))?;
    let project_id = parse_id(&project_key)?;
    let show_critical = match values.get("criticalPath").map(|path| path.as_ref()) {
        None | Some("show") => true,
        Some("hide") => false,
        _ => return Err(ApiError(CoreError::InvalidInput)),
    };
    Ok(Query {
        project_key: project_key.into_owned(),
        project_id,
        locale: locale.into_owned(),
        show_critical,
    })
}

async fn export_hit(client: Option<&redis::Client>, identity: &str) -> Result<(), ApiError> {
    let client = client.ok_or(ApiError(CoreError::LimiterUnavailable))?;
    let hash = Sha256::digest(identity.as_bytes());
    let minute = Utc::now().timestamp().div_euclid(60);
    let bucket = format!("mcp:rl:view-export:{hash:x}:{minute}");
    let count = tokio::time::timeout(Duration::from_secs(2), async {
        let mut connection = client.get_multiplexed_async_connection().await?;
        redis::pipe()
            .atomic()
            .cmd("INCR")
            .arg(&bucket)
            .cmd("EXPIRE")
            .arg(&bucket)
            .arg(90)
            .arg("NX")
            .ignore()
            .query_async::<(u64,)>(&mut connection)
            .await
    })
    .await
    .map_err(|_| ApiError(CoreError::LimiterUnavailable))?
    .map_err(|_| ApiError(CoreError::LimiterUnavailable))?;
    if count.0 > 10 {
        return Err(ApiError(CoreError::RateLimited));
    }
    Ok(())
}

fn cut(value: String, max: usize) -> String {
    value.chars().take(max).collect()
}

fn export_date(locale: &str, civil: CivilDateTime) -> String {
    let CivilDateTime {
        year,
        month,
        day,
        hour,
        minute,
        ..
    } = civil;
    let twelve_hour = (hour + 11) % 12 + 1;
    match locale {
        "zh-CN" => format!("{year}年{month}月{day}日 {hour:02}:{minute:02}"),
        "zh-HK" => {
            let period = if hour < 12 { "上午" } else { "下午" };
            format!("{year}年{month}月{day}日 {period}{twelve_hour}:{minute:02}")
        }
        _ => {
            let date = NaiveDate::from_ymd_opt(year, month, day).expect("valid civil date");
            let period = if hour < 12 { "AM" } else { "PM" };
            format!(
                "{}, {twelve_hour}:{minute:02} {period}",
                date.format("%b %-d, %Y")
            )
        }
    }
}

fn short_date(locale: &str, civil: &str) -> String {
    let Ok(date) = NaiveDate::parse_from_str(civil, "%Y-%m-%d") else {
        return civil.to_owned();
    };
    date.format(if locale == "en" {
        "%b %-d"
    } else {
        "%-m月%-d日"
    })
    .to_string()
}

fn render_input(
    mut snapshot: TimelineExportSnapshot,
    query: &Query,
) -> Result<(Value, String, String), ApiError> {
    let copy = &COPY[&query.locale];
    snapshot.timeline["projectId"] = json!(query.project_key);
    if !query.show_critical
        && let Some(items) = snapshot.timeline["items"].as_array_mut()
    {
        for item in items {
            item["critical"] = Value::Bool(false);
        }
    }
    let mut fingerprint = json!({
        "view": "timeline",
        "projectId": query.project_key,
        "criticalPath": if query.show_critical { "show" } else { "hide" },
        "locale": query.locale,
        "timeZone": snapshot.time_zone,
        "workspaceName": snapshot.workspace_name,
        "projectName": snapshot.project_name,
        "exporter": snapshot.exporter,
        "timeline": snapshot.timeline,
    });
    if !snapshot.phases.is_empty() {
        fingerprint["phases"] = json!(snapshot.phases);
    }
    let hash = format!("{:x}", Sha256::digest(canonical_json(&fingerprint)));
    let title = cut(
        copy.title.replace("{{project}}", &snapshot.project_name),
        200,
    );
    let subtitle = cut(
        [
            snapshot.workspace_name.clone(),
            copy.exported_by.replace("{{name}}", &snapshot.exporter),
        ]
        .join(" · "),
        300,
    );
    let generated = copy
        .generated
        .replace("{{date}}", &export_date(&query.locale, snapshot.civil))
        .replace("{{zone}}", &snapshot.time_zone);
    let footer = cut(
        [
            copy.confidential.replace("{{name}}", &snapshot.exporter),
            generated,
        ]
        .join(" · "),
        300,
    );
    let day = format!(
        "{:04}-{:02}-{:02}",
        snapshot.civil.year, snapshot.civil.month, snapshot.civil.day
    );
    let phase_dates: Vec<_> = snapshot
        .phases
        .iter()
        .map(|phase| (phase, phase.start.to_string(), phase.end.to_string()))
        .collect();
    let phases: Vec<_> = phase_dates
        .iter()
        .map(|(phase, start, end)| TimelinePhase {
            name: &phase.name,
            start,
            end,
        })
        .collect();
    let layout = build_timeline_layout(
        &fingerprint["timeline"],
        &query.locale,
        &TimelineLabels {
            title: &title,
            subtitle: &subtitle,
            today: &copy.today,
            footer: &footer,
            more: &|count| copy.more.replace("{{count}}", &count.to_string()),
            date: &|civil| short_date(&query.locale, civil),
        },
        &hash,
        &phases,
    )
    .map_err(|_| ApiError(CoreError::RenderFailed))?;
    let watermark = cut(
        [
            snapshot.exporter,
            snapshot.workspace_name,
            day.clone(),
            copy.eyebrow.clone(),
        ]
        .join(" · "),
        500,
    );
    let file_name = format!("taff-timeline-{day}-{}.png", &hash[..8]);
    let input = json!({
        "layout": layout,
        "watermark": { "text": watermark, "contentHash": hash },
        "contentHash": hash,
    });
    Ok((input, hash, file_name))
}

async fn export_timeline(
    state: &AppState,
    session: Session,
    path: Result<Path<String>, PathRejection>,
    query: &str,
) -> Result<Response, ApiError> {
    let Path(workspace_key) = path.map_err(|_| ApiError(CoreError::InvalidInput))?;
    let workspace_id = parse_id(&workspace_key)?;
    let query = parse_query(query)?;
    export_hit(state.redis.as_ref(), &session.user_id).await?;
    let snapshot = state
        .db
        .timeline_export_snapshot(
            &session.user_id,
            workspace_id,
            &workspace_key,
            query.project_id,
            Utc::now(),
        )
        .await
        .map_err(ApiError)?;
    let (input, hash, file_name) = render_input(snapshot, &query)?;
    state
        .db
        .record_timeline_export(
            &session.user_id,
            workspace_id,
            &query.project_key,
            &query.locale,
            &hash,
        )
        .await
        .map_err(ApiError)?;
    let png = tokio::time::timeout(
        Duration::from_secs(10),
        tokio::task::spawn_blocking(move || render_timeline(&input)),
    )
    .await
    .ok()
    .and_then(|result| result.ok())
    .and_then(|result| result.ok())
    .ok_or(ApiError(CoreError::RenderFailed))?;
    Ok((
        [
            (header::CONTENT_TYPE, HeaderValue::from_static("image/png")),
            (
                header::X_CONTENT_TYPE_OPTIONS,
                HeaderValue::from_static("nosniff"),
            ),
            (
                header::CONTENT_DISPOSITION,
                HeaderValue::from_str(&format!("attachment; filename=\"{file_name}\""))
                    .expect("ASCII file name"),
            ),
            (
                header::HeaderName::from_static("x-taff-content-hash"),
                HeaderValue::from_str(&hash).expect("hex hash"),
            ),
        ],
        png,
    )
        .into_response())
}

pub(crate) async fn timeline_image(
    State(state): State<AppState>,
    session: Result<AuthenticatedSession, ApiError>,
    path: Result<Path<String>, PathRejection>,
    RawQuery(query): RawQuery,
    headers: HeaderMap,
) -> Response {
    let authenticated = session.is_ok();
    let mut response = match session {
        Ok(AuthenticatedSession(session)) => {
            export_timeline(&state, session, path, query.as_deref().unwrap_or_default())
                .await
                .unwrap_or_else(IntoResponse::into_response)
        }
        Err(error) => error.into_response(),
    };
    let limited = response.status().as_u16() == 429;
    let reply = response.headers_mut();
    if authenticated {
        reply.insert(
            header::CACHE_CONTROL,
            HeaderValue::from_static("private, no-store"),
        );
    }
    if limited {
        reply.insert(header::RETRY_AFTER, HeaderValue::from_static("60"));
    }
    reply.insert(
        header::ACCESS_CONTROL_ALLOW_CREDENTIALS,
        HeaderValue::from_static("true"),
    );
    reply.append(header::VARY, HeaderValue::from_static("Origin"));
    if let Some(origin) = headers
        .get(header::ORIGIN)
        .filter(|origin| *origin == state.auth_origin.as_str())
    {
        reply.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, origin.clone());
    }
    response
}
