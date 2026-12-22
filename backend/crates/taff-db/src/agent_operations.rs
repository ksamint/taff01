//! Immutable revisions for workspace automation policy and central provider
//! metadata. Editing or previewing a policy cannot enqueue work or spend.
use crate::{Db, MutationActor, time_tracking::workspace_person, write::database_error};
use serde::{Deserialize, Serialize};
use sqlx::{PgConnection, types::Json};
use std::{
    collections::{BTreeSet, HashSet},
    hash::Hash,
    sync::LazyLock,
};
use taff_domain::{Action, CoreError, Result};
use taff_worker::{Policy, Preview, Provider};
use uuid::Uuid;

const MAX_MICROS: u64 = 9_007_199_254_740_991;
const CATEGORIES: [&str; 4] = ["aggregates", "task", "attachments", "memory"];
static TOOLS: LazyLock<BTreeSet<String>> = LazyLock::new(|| {
    let schemas: serde_json::Map<String, serde_json::Value> = serde_json::from_str(include_str!(
        "../../../../packages/schemas/generated/mcp-tools.json"
    ))
    .expect("generated tool definitions");
    schemas.keys().cloned().collect()
});

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SaveOperations {
    workspace_id: Uuid,
    version: i32,
    registry_version: i32,
    policy: Policy,
    providers: Option<Vec<Provider>>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PreviewInput {
    workspace_id: Uuid,
    version: i32,
    registry_version: i32,
    agent_id: Uuid,
    executor_ids: Vec<String>,
    category: String,
    event: Option<String>,
    #[serde(default)]
    value: String,
}
#[derive(sqlx::FromRow, Serialize)]
struct Agent {
    id: Uuid,
    name: String,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Operations {
    workspace_id: Uuid,
    version: i32,
    registry_version: i32,
    system_admin: bool,
    providers: Vec<Provider>,
    agents: Vec<Agent>,
    tools: &'static BTreeSet<String>,
    policy: Policy,
}
fn unique<T: Eq + Hash>(items: impl Iterator<Item = T>) -> bool {
    let mut seen = HashSet::new();
    items.take(101).all(|x| seen.insert(x)) && seen.len() <= 100
}
fn slug(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 64
        && s.bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}
fn label(s: &str, max: usize) -> bool {
    !s.trim().is_empty() && s.chars().count() <= max && !s.contains('\0')
}
fn valid_chain(policy: &Policy, id: Uuid, depth: u8) -> bool {
    depth <= 3
        && policy
            .handoffs
            .iter()
            .filter(|h| h.from == id)
            .all(|h| valid_chain(policy, h.to, depth + 1))
}
fn validate(policy: &Policy, providers: &[Provider], agents: &[Agent]) -> Result<()> {
    let valid = policy.budget_micros <= MAX_MICROS
        && unique(providers.iter().map(|p| &p.id))
        && providers
            .iter()
            .all(|p| slug(&p.id) && label(&p.name, 80) && label(&p.model, 128))
        && unique(policy.grants.iter().map(|g| &g.provider_id))
        && policy.grants.iter().all(|g| {
            providers.iter().any(|p| p.id == g.provider_id)
                && unique(g.categories.iter())
                && g.categories
                    .iter()
                    .all(|c| CATEGORIES.contains(&c.as_str()))
        })
        && unique(policy.executors.iter().map(|e| &e.id))
        && policy.executors.iter().all(|e| {
            slug(&e.id) && label(&e.name, 80) && matches!(e.kind.as_str(), "managed" | "external")
        })
        && unique(policy.definitions.iter().map(|d| d.agent_id))
        && policy.definitions.iter().all(|d| {
            let provider_ok = d
                .provider_id
                .as_ref()
                .is_some_and(|id| policy.grants.iter().any(|g| g.provider_id == *id));
            agents.iter().any(|a| a.id == d.agent_id)
                && label(&d.instructions, 4000)
                && (d.deliverable.is_empty() || label(&d.deliverable, 500))
                && d.budget_micros <= MAX_MICROS
                && (d.provider_id.is_none() || provider_ok)
                && unique(d.tools.iter())
                && d.tools.iter().all(|t| TOOLS.contains(t))
                && !d.executor_ids.is_empty()
                && unique(d.executor_ids.iter())
                && d.executor_ids.iter().all(|id| {
                    policy
                        .executors
                        .iter()
                        .any(|e| e.id == *id && (e.kind == "external" || provider_ok))
                })
                && match d.trigger.as_str() {
                    "manual" | "assignment" => d.condition.is_empty(),
                    "state" | "label" => label(&d.condition, 80),
                    _ => false,
                }
        })
        && unique(policy.handoffs.iter().map(|h| (h.from, h.to)))
        && policy.handoffs.iter().all(|h| {
            [h.from, h.to]
                .iter()
                .all(|id| policy.definitions.iter().any(|d| d.agent_id == *id))
                && valid_chain(policy, h.from, 0)
        });
    if valid {
        Ok(())
    } else {
        Err(CoreError::InvalidInput)
    }
}
async fn snapshot(
    conn: &mut PgConnection,
    user: &str,
    workspace: Uuid,
) -> Result<(Uuid, Operations)> {
    let person = workspace_person(conn, user, workspace).await?;
    person.require(Action::WorkspaceManage)?;
    let system_admin = sqlx::query_scalar("SELECT system_admin FROM users WHERE id=$1 FOR SHARE")
        .bind(user)
        .fetch_one(&mut *conn)
        .await
        .map_err(database_error)?;
    let agents=sqlx::query_as("SELECT id,name FROM members WHERE workspace_id=$1 AND kind='agent' ORDER BY name,id FOR SHARE")
        .bind(workspace).fetch_all(&mut *conn).await.map_err(database_error)?;
    let (version,Json(policy))=sqlx::query_as::<_,(i32,Json<Policy>)>("SELECT version,policy FROM agent_policy_revisions WHERE workspace_id=$1 ORDER BY version DESC LIMIT 1")
        .bind(workspace).fetch_optional(&mut *conn).await.map_err(database_error)?.unwrap_or((0,Json(Policy::default())));
    let (registry_version, Json(providers)) = sqlx::query_as::<_, (i32, Json<Vec<Provider>>)>(
        "SELECT version,providers FROM model_registry_revisions ORDER BY version DESC LIMIT 1",
    )
    .fetch_optional(conn)
    .await
    .map_err(database_error)?
    .unwrap_or((0, Json(vec![])));
    Ok((
        person.id,
        Operations {
            workspace_id: workspace,
            version,
            registry_version,
            system_admin,
            providers,
            agents,
            tools: &TOOLS,
            policy,
        },
    ))
}
impl Operations {
    fn check(&self, version: i32, registry: i32) -> Result<()> {
        if version != self.version || registry != self.registry_version {
            Err(CoreError::Conflict)
        } else {
            Ok(())
        }
    }
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Prediction {
    #[serde(flatten)]
    route: Preview,
    reason: &'static str,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct Revision {
    version: i32,
    instructions: String,
    deliverable: String,
}

impl Db {
    // Return only author-written text. Restoration must never restore
    // grants, models, bindings or triggers from an old revision.
    pub async fn revisions(
        &self,
        user: &str,
        workspace: Uuid,
        agent: Uuid,
        before: i32,
    ) -> Result<Vec<Revision>> {
        if before < 1 {
            return Err(CoreError::InvalidInput);
        }
        let mut tx = self
            .start_transaction("BEGIN ISOLATION LEVEL REPEATABLE READ")
            .await?;
        let (_, view) = snapshot(&mut tx, user, workspace).await?;
        if !view.agents.iter().any(|a| a.id == agent) {
            return Err(CoreError::NotFound);
        }
        let history=sqlx::query_as(
            "SELECT version,d->>'instructions' AS instructions,coalesce(d->>'deliverable','') AS deliverable
             FROM agent_policy_revisions p CROSS JOIN LATERAL jsonb_array_elements(p.policy->'definitions') d
             WHERE p.workspace_id=$1 AND d->>'agentId'=$2 AND p.version<$3
             ORDER BY version DESC LIMIT 20")
             .bind(workspace).bind(agent.to_string()).bind(before.min(view.version))
             .fetch_all(&mut *tx).await.map_err(database_error)?;
        tx.commit().await.map_err(database_error)?;
        Ok(history)
    }
    pub async fn operations(&self, user: &str, workspace: Uuid) -> Result<Operations> {
        let mut tx = self
            .start_transaction("BEGIN ISOLATION LEVEL REPEATABLE READ")
            .await?;
        let (_, view) = snapshot(&mut tx, user, workspace).await?;
        tx.commit().await.map_err(database_error)?;
        Ok(view)
    }
    pub async fn preview_operations(&self, user: &str, input: PreviewInput) -> Result<Prediction> {
        let view = self.operations(user, input.workspace_id).await?;
        view.check(input.version, input.registry_version)?;
        if !CATEGORIES.contains(&input.category.as_str())
            || !unique(input.executor_ids.iter())
            || !view.agents.iter().any(|a| a.id == input.agent_id)
            || input
                .executor_ids
                .iter()
                .any(|id| !view.policy.executors.iter().any(|e| e.id == *id))
        {
            return Err(CoreError::InvalidInput);
        }
        let event = input.event.as_deref().unwrap_or("manual");
        if !matches!(event, "manual" | "assignment" | "label" | "state")
            || input.value.chars().count() > 80
        {
            return Err(CoreError::InvalidInput);
        }
        let matches = view
            .policy
            .definitions
            .iter()
            .any(|d| d.agent_id == input.agent_id && d.matches_event(event, &input.value));
        let mut route = view.policy.preview(
            &view.providers,
            input.agent_id,
            &input.executor_ids,
            &input.category,
        );
        let reason = if !matches {
            route.blocked = true;
            route.eligible.clear();
            "eventMismatch"
        } else if view.policy.hold {
            "onHold"
        } else if route.budget_micros == 0 {
            "noBudget"
        } else if route.blocked {
            "noEligible"
        } else {
            "matched"
        };
        Ok(Prediction { route, reason })
    }
    pub async fn save_operations(&self, user: &str, input: SaveOperations) -> Result<Operations> {
        self.mutate(MutationActor::Person(user),async move|conn|{
            // Serialize registry changes against every consent decision, and
            // workspace edits against each other, even for the first revision.
            let lock=if input.providers.is_some(){"SELECT pg_advisory_xact_lock(hashtextextended('taff:models',0))"}else{"SELECT pg_advisory_xact_lock_shared(hashtextextended('taff:models',0))"};
            sqlx::query(lock).execute(&mut *conn).await?;
            sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))").bind(format!("taff:policies:{}",input.workspace_id)).execute(&mut *conn).await?;
            let (actor,mut view)=snapshot(conn,user,input.workspace_id).await?;
            if input.providers.is_some()&&!view.system_admin{return Err(CoreError::Forbidden.into())}
            view.check(input.version,input.registry_version)?;
            if let Some(providers)=input.providers{
                // Model replacement needs a fresh id and independent consent.
                if view.providers.iter().any(|old| !providers.iter().any(|new|new.id==old.id&&new.model==old.model)){
                   return Err(CoreError::InvalidInput.into())
                }
                if view.providers!=providers{
                    view.registry_version+=1;
                    view.providers=providers;
                    sqlx::query("INSERT INTO model_registry_revisions(workspace_id,version,providers,created_by) VALUES($1,$2,$3,$4)")
                        .bind(input.workspace_id).bind(view.registry_version).bind(Json(&view.providers)).bind(actor).execute(&mut *conn).await?;
                }
            }
            validate(&input.policy,&view.providers,&view.agents)?;
            if view.policy.executors.iter().any(|old|input.policy.executors.iter().any(|e|e.id==old.id&&e.kind!=old.kind)){
                return Err(CoreError::InvalidInput.into());
            }
            view.version+=1;
            view.policy=input.policy;
            sqlx::query("INSERT INTO agent_policy_revisions(workspace_id,version,policy,created_by) VALUES($1,$2,$3,$4)")
                .bind(input.workspace_id).bind(view.version).bind(Json(&view.policy)).bind(actor).execute(conn).await?;
            Ok(view)
        }).await
    }
}
