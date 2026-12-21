use std::{sync::LazyLock, time::Instant};

use axum::{
    Json,
    body::{Body, to_bytes},
    extract::Request,
    http::{HeaderMap, HeaderValue, Method, StatusCode, header},
    response::{IntoResponse, Response},
};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use taff_domain::{Action, CoreError, ResolvedAgent, Resource, can};
use uuid::Uuid;

use crate::{ApiError, AppState, mcp_upstream::McpUpstream, rate_limit, timeline::parse_id};

const MAX_BODY: usize = 1_048_576;
const MODERN: &str = "2026-07-28";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Catalog {
    server_info: Value,
    tools: Vec<Value>,
}

static CATALOG: LazyLock<Catalog> = LazyLock::new(|| {
    serde_json::from_str(include_str!(
        "../../../../packages/schemas/generated/mcp-rust-reads.json"
    ))
    .expect("generated Rust MCP catalog")
});

struct Tool {
    name: String,
    validator: jsonschema::Validator,
}

static TOOLS: LazyLock<Vec<Tool>> = LazyLock::new(|| {
    CATALOG
        .tools
        .iter()
        .map(|tool| Tool {
            name: tool["name"].as_str().expect("tool name").to_owned(),
            validator: jsonschema::validator_for(&tool["inputSchema"])
                .expect("tool arguments schema"),
        })
        .collect()
});

static TIMELINE_TOOL: LazyLock<Tool> = LazyLock::new(|| {
    let schemas: Value = serde_json::from_str(include_str!(
        "../../../../packages/schemas/generated/mcp-tools.json"
    ))
    .expect("generated MCP tool schemas");
    Tool {
        name: "views.image".into(),
        validator: jsonschema::validator_for(&schemas["views.image"])
            .expect("view image arguments schema"),
    }
});

#[derive(Clone)]
pub(crate) struct Settings {
    pub(crate) token_pepper: std::sync::Arc<str>,
    pub(crate) rate_limit: u64,
}

fn supports_call(headers: &HeaderMap, params: &Value, name: &str) -> Option<bool> {
    let accept = headers.get(header::ACCEPT)?.to_str().ok()?;
    let protocol = headers
        .get("mcp-protocol-version")
        .and_then(|value| value.to_str().ok());
    let meta = &params["_meta"];
    let current = meta["io.modelcontextprotocol/protocolVersion"].as_str() == Some(MODERN);
    if current && protocol == Some(MODERN) {
        let method = headers.get("mcp-method")?;
        let tool = headers.get("mcp-name")?;
        let client = &meta["io.modelcontextprotocol/clientInfo"];
        return (accept.contains("application/json")
            && method == "tools/call"
            && tool == name
            && client["name"].is_string()
            && client["version"].is_string()
            && meta["io.modelcontextprotocol/clientCapabilities"].is_object())
        .then_some(true);
    }
    (protocol.is_none_or(|value| {
        matches!(
            value,
            "2025-11-25" | "2025-06-18" | "2025-03-26" | "2024-11-05"
        )
    }) && !current
        && accept.contains("application/json")
        && accept.contains("text/event-stream"))
    .then_some(false)
}

async fn append_catalog(response: Response) -> Response {
    if !response.status().is_success() {
        return response;
    }
    let (mut parts, body) = response.into_parts();
    let Ok(bytes) = to_bytes(body, MAX_BODY).await else {
        return StatusCode::BAD_GATEWAY.into_response();
    };
    let Ok(mut content) = serde_json::from_slice::<Value>(&bytes) else {
        return Response::from_parts(parts, Body::from(bytes));
    };
    let Some(tools) = content["result"]["tools"].as_array_mut() else {
        return Response::from_parts(parts, Body::from(bytes));
    };
    tools.extend(CATALOG.tools.iter().cloned());
    parts.headers.remove(header::CONTENT_LENGTH);
    Response::from_parts(parts, Body::from(content.to_string()))
}

pub(crate) async fn dispatch(
    state: &AppState,
    settings: &Settings,
    upstream: &McpUpstream,
    request: Request,
) -> Response {
    if request.method() != Method::POST
        || request.uri().path() != "/mcp"
        || !request
            .headers()
            .get(header::CONTENT_TYPE)
            .is_some_and(|value| {
                value.to_str().is_ok_and(|value| {
                    value
                        .split(';')
                        .next()
                        .is_some_and(|mime| mime.trim().eq_ignore_ascii_case("application/json"))
                })
            })
    {
        return upstream.send(request).await;
    }
    if request
        .headers()
        .get(header::CONTENT_LENGTH)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.parse::<usize>().ok())
        .is_some_and(|len| len > MAX_BODY)
    {
        return upstream.send(request).await;
    }
    let (parts, body) = request.into_parts();
    let Ok(bytes) = to_bytes(body, MAX_BODY).await else {
        return (
            StatusCode::PAYLOAD_TOO_LARGE,
            Json(json!({"error":"invalid_input"})),
        )
            .into_response();
    };
    let parsed = serde_json::from_slice::<Value>(&bytes).ok();
    let Some(parsed) = parsed.filter(|value| value["jsonrpc"] == "2.0") else {
        return upstream
            .send(Request::from_parts(parts, Body::from(bytes)))
            .await;
    };
    if parsed["method"] == "tools/list" {
        return append_catalog(
            upstream
                .send(Request::from_parts(parts, Body::from(bytes)))
                .await,
        )
        .await;
    }
    let name = parsed["params"]["name"].as_str().unwrap_or_default();
    let args = &parsed["params"]["arguments"];
    let selected = if name == "views.image" && args["view"] == "timeline" {
        Some(&*TIMELINE_TOOL)
    } else {
        TOOLS.iter().find(|tool| tool.name == name)
    };
    let id = &parsed["id"];
    if parsed["method"] == "tools/call"
        && (id.is_string() || id.is_number())
        && let Some(tool) = selected
        && let Some(modern) = supports_call(&parts.headers, &parsed["params"], name)
    {
        return handle_call(state, settings, &parts.headers, tool, id, args, modern).await;
    }
    upstream
        .send(Request::from_parts(parts, Body::from(bytes)))
        .await
}

fn unauthorized(state: &AppState) -> Response {
    let mut response = ApiError(CoreError::Unauthorized).into_response();
    let challenge = format!(
        "Bearer realm=\"taff\", resource_metadata=\"{}/.well-known/oauth-protected-resource/mcp\"",
        state.auth_origin
    );
    if let Ok(value) = HeaderValue::from_str(&challenge) {
        response
            .headers_mut()
            .insert(header::WWW_AUTHENTICATE, value);
    }
    response
}

async fn read_tool(
    state: &AppState,
    agent: &ResolvedAgent,
    name: &str,
    id: Uuid,
) -> taff_domain::Result<Value> {
    let result = match name {
        "tasks.criteria.list" => {
            serde_json::to_value(state.db.agent_task_criteria(agent, id).await?)
        }
        "tasks.links.list" => serde_json::to_value(state.db.agent_task_links(agent, id).await?),
        "tasks.fields.list" => serde_json::to_value(state.db.agent_task_fields(agent, id).await?),
        "projects.fields.list" => {
            serde_json::to_value(state.db.agent_project_fields(agent, id).await?)
        }
        "projects.scenarios.list" => return state.db.agent_scenarios(agent, id).await,
        "projects.baselines.list" => {
            serde_json::to_value(state.db.agent_project_baselines(agent, id).await?)
        }
        "projects.hill.list" => serde_json::to_value(state.db.agent_project_hill(agent, id).await?),
        "projects.appetites.list" => {
            serde_json::to_value(state.db.agent_project_appetites(agent, id).await?)
        }
        "projects.states.list" => {
            serde_json::to_value(state.db.agent_project_states(agent, id).await?)
        }
        "projects.phases.list" => {
            serde_json::to_value(state.db.agent_project_phases(agent, id).await?)
        }
        "projects.updates.list" => {
            serde_json::to_value(state.db.agent_project_health(agent, id).await?)
        }
        _ => return Err(CoreError::InvalidInput),
    };
    result.map_err(|error| CoreError::Other(error.into()))
}

async fn handle_call(
    state: &AppState,
    settings: &Settings,
    headers: &HeaderMap,
    tool: &Tool,
    rpc_id: &Value,
    args: &Value,
    modern: bool,
) -> Response {
    let started = Instant::now();
    if headers
        .get(header::ORIGIN)
        .is_some_and(|origin| origin != state.auth_origin.as_str())
    {
        return ApiError(CoreError::Forbidden).into_response();
    }
    let token = headers
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "))
        .map(str::trim)
        .filter(|token| !token.is_empty() && token.encode_utf16().count() <= 200);
    let Some(token) = token else {
        return unauthorized(state);
    };
    let bucket = format!("{:x}", Sha256::digest(token.as_bytes()));
    if !rate_limit::allowed(state.redis.as_ref(), &bucket, settings.rate_limit)
        .await
        .unwrap_or(false)
    {
        return ApiError(CoreError::RateLimited).into_response();
    }
    let principal = match state
        .db
        .authenticate_agent_token(token, &settings.token_pepper)
        .await
    {
        Ok(Some(principal)) => principal,
        Ok(None) => return unauthorized(state),
        Err(error) => return ApiError(error).into_response(),
    };
    let image = tool.name == "views.image";
    let mut log_principal = &principal;
    let agent;
    let result = if tool.validator.is_valid(args) {
        match state
            .db
            .resolve_agent_workspace(&principal, args["workspaceId"].as_str())
            .await
        {
            Ok(resolved) => {
                agent = resolved;
                log_principal = &agent.principal;
                let resource = Resource {
                    workspace_id: Some(agent.actor.workspace_id.clone()),
                    ..Resource::default()
                };
                if image {
                    crate::timeline_export::agent_image(state, &agent, args).await
                } else if tool.name == "agents.memory.list" {
                    // Plan 0006 G1: the calling agent's own approved notes; no id to pass.
                    state.db.agent_own_memories(&agent).await.and_then(|notes| {
                        serde_json::to_value(notes).map_err(|error| CoreError::Other(error.into()))
                    })
                } else if tool.name == "collections.list" {
                    // Plan 0005 W2: the collections of the agent's organization with roll-ups.
                    state
                        .db
                        .agent_collections(&agent)
                        .await
                        .and_then(|collections| {
                            serde_json::to_value(collections)
                                .map_err(|error| CoreError::Other(error.into()))
                        })
                } else if tool.name == "goals.list" {
                    // Plan 0005 W3: the goals of the agent's organization with current values.
                    state.db.agent_goals(&agent).await.and_then(|goals| {
                        serde_json::to_value(goals).map_err(|error| CoreError::Other(error.into()))
                    })
                } else if tool.name == "cycles.list" {
                    // Plan 0005 T3: a team's cycles and their tasks.
                    match parse_id(args["teamId"].as_str().unwrap_or_default()) {
                        Ok(team) => {
                            state
                                .db
                                .agent_team_cycles(&agent, team)
                                .await
                                .and_then(|cycles| {
                                    serde_json::to_value(cycles)
                                        .map_err(|error| CoreError::Other(error.into()))
                                })
                        }
                        Err(ApiError(error)) => Err(error),
                    }
                } else if tool.name == "timelines.read" {
                    // Plan 0005 T2: one Gantt over projects, a team or a collection.
                    match crate::combined_timeline::agent_selection(args) {
                        Ok(selection) => state
                            .db
                            .agent_combined_timeline(&agent, selection)
                            .await
                            .and_then(|timeline| {
                                serde_json::to_value(timeline)
                                    .map_err(|error| CoreError::Other(error.into()))
                            }),
                        Err(error) => Err(error),
                    }
                } else if tool.name == "teams.list" {
                    // Plan 0005 W1: the teams of the agent's organization; no id to pass.
                    state.db.agent_teams(&agent).await.and_then(|teams| {
                        serde_json::to_value(teams).map_err(|error| CoreError::Other(error.into()))
                    })
                } else if can(Some(&agent.actor), Action::WorkspaceRead, &resource) {
                    let key = if tool.name.starts_with("tasks.") {
                        "taskId"
                    } else {
                        "projectId"
                    };
                    match parse_id(args[key].as_str().unwrap_or_default()) {
                        Ok(id) => read_tool(state, &agent, &tool.name, id).await,
                        Err(ApiError(error)) => Err(error),
                    }
                } else {
                    Err(CoreError::Forbidden)
                }
            }
            Err(error) => Err(error),
        }
    } else {
        Err(CoreError::InvalidInput)
    };
    let (status, mut payload) = match result {
        Ok(payload) if image => ("ok", payload),
        Ok(value) => (
            "ok",
            json!({
                "content": [{"type":"text","text":value.to_string()}],
                "structuredContent": {"result": value},
            }),
        ),
        Err(error) => (
            if matches!(error, CoreError::Forbidden) {
                "denied"
            } else {
                "error"
            },
            json!({"isError":true,"content":[{"type":"text","text":error.code()}]}),
        ),
    };
    let elapsed_ms = i32::try_from(started.elapsed().as_millis()).unwrap_or(i32::MAX);
    if state
        .db
        .record_mcp_read(log_principal, &tool.name, status, elapsed_ms)
        .await
        .is_err()
    {
        tracing::error!("MCP call log failed");
    }
    if modern {
        payload["resultType"] = json!("complete");
        payload["_meta"] = json!({"io.modelcontextprotocol/serverInfo": CATALOG.server_info});
    }
    Json(json!({"jsonrpc":"2.0","id":rpc_id,"result":payload})).into_response()
}
