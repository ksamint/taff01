//! Reads disposable fixtures for the TypeScript Node-to-Rust parity replay.

use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::postgres::PgConnectOptions;
use taff_db::Db;
use taff_domain::{Action, AgentPrincipal, CoreError, Resource, can};

#[derive(Deserialize)]
struct Input {
    pepper: String,
    cases: Vec<Case>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Case {
    token: String,
    workspace_id: Option<String>,
}

fn principal(agent: &AgentPrincipal) -> Value {
    let mut value = json!(agent);
    value["kind"] = json!("agent");
    value
}

async fn observe(db: &Db, case: Case, pepper: &str) -> Value {
    let bearer = match db.authenticate_agent_token(&case.token, pepper).await {
        Ok(Some(bearer)) => bearer,
        Ok(None) => return json!({ "authenticated": null }),
        Err(error) => return json!({ "error": error.code(), "status": error.status() }),
    };
    let resolved = match db
        .resolve_agent_workspace(&bearer, case.workspace_id.as_deref())
        .await
    {
        Ok(resolved) => resolved,
        Err(error) => {
            return json!({
                "authenticated": principal(&bearer), "error": error.code(), "status": error.status(),
            });
        }
    };
    let can_read = can(
        Some(&resolved.actor),
        Action::WorkspaceRead,
        &Resource {
            workspace_id: Some(resolved.principal.workspace_id.clone()),
            ..Resource::default()
        },
    );
    json!({
        "authenticated": principal(&bearer), "resolved": principal(&resolved.principal),
        "actor": resolved.actor, "readStatus": if can_read { 200 } else { 403 },
    })
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let url = std::env::var("TEST_DATABASE_URL")?;
    let endpoint: PgConnectOptions = url.parse().map_err(|_| CoreError::InvalidInput)?;
    anyhow::ensure!(
        matches!(endpoint.get_host(), "127.0.0.1" | "localhost" | "::1")
            && endpoint
                .get_database()
                .is_some_and(|db| db.ends_with("_test")),
        "agent access replay requires a loopback _test database"
    );
    let input: Input = serde_json::from_reader(std::io::stdin().lock())?;
    let db = Db::connect(&url).await?;
    let mut results = Vec::with_capacity(input.cases.len());
    for case in input.cases {
        results.push(observe(&db, case, &input.pepper).await);
    }
    serde_json::to_writer(std::io::stdout().lock(), &results)?;
    Ok(())
}
