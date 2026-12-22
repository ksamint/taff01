//! PT-7. Proposals are separate audited records. Simulation never writes to the plan.
use crate::{
    Db, MutationActor,
    agent_access::require_current_agent_reader,
    collections::admin,
    plan_baselines::{ProjectReader, reader},
    scenario_engine::{Change, Comparison, Link, Task, compare},
    write::database_error,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::{PgConnection, types::Json};
use std::collections::HashSet;
use taff_domain::{Action, CoreError, ResolvedAgent, Resource, Result, can};
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Create {
    pub project_id: Uuid,
    pub name: String,
    pub changes: Vec<Change>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Edit {
    pub version: i32,
    pub name: String,
    pub changes: Vec<Change>,
}

#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Scenario {
    id: Uuid,
    project_id: Uuid,
    name: String,
    version: i32,
    changes: Json<Vec<Change>>,
}

async fn project_of(conn: &mut PgConnection, id: Uuid) -> Result<Uuid> {
    sqlx::query_scalar("SELECT project_id FROM scenarios WHERE id=$1 AND archived_at IS NULL")
        .bind(id)
        .fetch_optional(conn)
        .await
        .map_err(database_error)?
        .ok_or(CoreError::NotFound)
}

async fn editor(
    conn: &mut PgConnection,
    user: &str,
    project: Uuid,
    action: Action,
) -> Result<ProjectReader> {
    let who = reader(conn, user, project).await?;
    if who.archived
        || !can(
            Some(&who.actor),
            action,
            &Resource {
                workspace_id: Some(who.workspace_id.to_string()),
                lead_id: who.lead_id.map(|id| id.to_string()),
                ..Resource::default()
            },
        )
    {
        return Err(CoreError::Forbidden);
    }
    Ok(who)
}

async fn saved(conn: &mut PgConnection, project: Uuid, id: Option<Uuid>) -> Result<Vec<Scenario>> {
    sqlx::query_as("SELECT s.id,s.project_id,s.name,s.version,
        (SELECT coalesce(jsonb_agg(c.payload ORDER BY c.position),'[]'::jsonb)
         FROM scenario_changes c WHERE c.workspace_id=s.workspace_id AND c.scenario_id=s.id) AS changes
        FROM scenarios s WHERE s.project_id=$1 AND s.archived_at IS NULL
        AND ($2::uuid IS NULL OR s.id=$2) ORDER BY s.name,s.id")
        .bind(project).bind(id).fetch_all(conn).await.map_err(database_error)
}

pub enum Save {
    New(Create),
    Replace(Uuid, Edit),
}
struct Plan {
    tasks: Vec<Task>,
    links: Vec<Link>,
    members: Vec<Value>,
}
impl Plan {
    async fn load(
        conn: &mut PgConnection,
        workspace: Uuid,
        project: Uuid,
        who: Option<&ProjectReader>,
    ) -> Result<Self> {
        // Capacity is private. Filter at the SQL boundary before the simulation.
        let mut members = Vec::new();
        let mut authorized = Vec::new();
        if let Some(who) = who {
            let people: Vec<(Uuid, String)> = sqlx::query_as(
                "SELECT id,name FROM members WHERE workspace_id=$1 AND kind='person'
                 AND ($2 OR id=$3) ORDER BY name,id",
            )
            .bind(workspace)
            .bind(admin(&who.actor, workspace))
            .bind(who.member_id)
            .fetch_all(&mut *conn)
            .await
            .map_err(database_error)?;
            for (id, name) in people {
                authorized.push(id);
                members.push(json!({"id":id,"name":name}));
            }
        }
        let tasks:Vec<Task>=sqlx::query_as(
            "WITH plan AS (
                SELECT t.id,t.title,t.number,t.status,p.start_date,p.duration_days,p.version,
                CASE WHEN w.kind='person' THEN t.worker_id ELSE t.owner_id END AS assignee
                FROM tasks t LEFT JOIN members w ON w.id=t.worker_id AND w.workspace_id=t.workspace_id
                LEFT JOIN task_plans p ON p.id=t.id AND p.workspace_id=t.workspace_id AND p.archived_at IS NULL
                WHERE t.workspace_id=$1 AND t.project_id=$2 AND t.archived_at IS NULL)
            SELECT id,title,start_date,duration_days,version,
                CASE WHEN status<>'done' AND assignee=ANY($3) THEN assignee END AS member_id
            FROM plan ORDER BY number LIMIT 10001")
            .bind(workspace).bind(project).bind(&authorized).fetch_all(&mut *conn).await.map_err(database_error)?;
        if tasks.len() > 10000 {
            return Err(CoreError::InvalidInput);
        }
        let ids: Vec<_> = tasks.iter().map(|t| t.id).collect();
        let links = sqlx::query_as(
            r#"SELECT id,predecessor_task_id AS "from",successor_task_id AS "to",version
            FROM task_dependencies WHERE workspace_id=$1 AND predecessor_task_id=ANY($2)
            AND successor_task_id=ANY($2) ORDER BY id"#,
        )
        .bind(workspace)
        .bind(ids)
        .fetch_all(conn)
        .await
        .map_err(database_error)?;
        Ok(Self {
            tasks,
            links,
            members,
        })
    }
    fn comparison(&self, scenario: &Scenario) -> Result<Comparison> {
        compare(&self.tasks, &self.links, &scenario.changes).map_err(|_| CoreError::Conflict)
    }
}

impl Db {
    pub async fn scenarios(&self, user: &str, project: Uuid) -> Result<Value> {
        let mut tx = self
            .start_transaction("BEGIN ISOLATION LEVEL REPEATABLE READ")
            .await?;
        let who = editor(&mut tx, user, project, Action::ScenarioRead).await?;
        let plan = Plan::load(&mut tx, who.workspace_id, project, Some(&who)).await?;
        let scenarios = saved(&mut tx, project, None).await?;
        tx.commit().await.map_err(database_error)?;
        Ok(
            json!({"scenarios":scenarios,"tasks":plan.tasks,"links":plan.links,"members":plan.members}),
        )
    }
    pub async fn scenario(&self, user: &str, id: Uuid, comparison: bool) -> Result<Value> {
        let mut tx = self
            .start_transaction("BEGIN ISOLATION LEVEL REPEATABLE READ")
            .await?;
        let project = project_of(&mut tx, id).await?;
        let who = editor(&mut tx, user, project, Action::ScenarioRead).await?;
        let scenario = saved(&mut tx, project, Some(id))
            .await?
            .pop()
            .ok_or(CoreError::NotFound)?;
        let result = if comparison {
            let plan = Plan::load(&mut tx, who.workspace_id, project, Some(&who)).await?;
            json!(plan.comparison(&scenario)?)
        } else {
            json!(scenario)
        };
        tx.commit().await.map_err(database_error)?;
        Ok(result)
    }

    pub async fn agent_scenarios(&self, agent: &ResolvedAgent, project: Uuid) -> Result<Value> {
        let mut tx = self.read_snapshot().await?;
        let actor = require_current_agent_reader(&mut tx, agent).await?;
        let workspace: Uuid =
            sqlx::query_scalar("SELECT workspace_id FROM projects WHERE id=$1 AND NOT archived")
                .bind(project)
                .fetch_optional(&mut *tx)
                .await
                .map_err(database_error)?
                .ok_or(CoreError::Forbidden)?;
        if !can(
            Some(&actor),
            Action::ScenarioRead,
            &Resource {
                workspace_id: Some(workspace.to_string()),
                ..Resource::default()
            },
        ) {
            return Err(CoreError::Forbidden);
        }
        let plan = Plan::load(&mut tx, workspace, project, None).await?;
        let visible: HashSet<_> = plan.tasks.iter().map(|t| t.id).collect();
        let mut entries = Vec::new();
        for mut scenario in saved(&mut tx, project, None).await? {
            scenario.changes.retain(|change| match change {
                Change::Task { task_id, .. } => visible.contains(task_id),
                Change::Dependency { from, to, .. } => {
                    visible.contains(from) && visible.contains(to)
                }
            });
            let mut entry = json!(scenario);
            entry["comparison"] = json!(plan.comparison(&scenario).ok());
            entries.push(entry);
        }
        tx.commit().await.map_err(database_error)?;
        Ok(json!({"scenarios":entries}))
    }

    pub async fn save_scenario(&self, user: &str, input: Save) -> Result<Scenario> {
        self.mutate(MutationActor::Person(user), async move |conn| {
            save(conn, user, input).await
        })
        .await
    }
}

async fn save(
    conn: &mut PgConnection,
    user: &str,
    input: Save,
) -> std::result::Result<Scenario, crate::write::MutationError> {
    let (project, name, changes, previous) = match input {
        Save::New(input) => (input.project_id, input.name, input.changes, None),
        Save::Replace(id, input) => (
            project_of(conn, id).await?,
            input.name,
            input.changes,
            Some((id, input.version)),
        ),
    };
    let who = editor(conn, user, project, Action::ScenarioManage).await?;
    let name = name.trim();
    if name.is_empty()
        || name.chars().count() > 80
        || name.contains('\0')
        || changes.is_empty()
        || changes.len() > 100
    {
        return Err(CoreError::InvalidInput.into());
    }
    let plan = Plan::load(conn, who.workspace_id, project, Some(&who)).await?;
    compare(&plan.tasks, &plan.links, &changes)?;
    let id = if let Some((id, version)) = previous {
        let changed = sqlx::query(
            "UPDATE scenarios SET name=$1,version=version+1
                    WHERE id=$2 AND version=$3 AND archived_at IS NULL",
        )
        .bind(name)
        .bind(id)
        .bind(version)
        .execute(&mut *conn)
        .await?;
        if changed.rows_affected() != 1 {
            return Err(CoreError::Conflict.into());
        }
        sqlx::query("DELETE FROM scenario_changes WHERE scenario_id=$1")
            .bind(id)
            .execute(&mut *conn)
            .await?;
        id
    } else {
        sqlx::query(
            "SELECT pg_advisory_xact_lock(
                    hashtextextended('taff:scenarios:' || $1::text,0))",
        )
        .bind(project.to_string())
        .execute(&mut *conn)
        .await?;
        let count: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM scenarios
                    WHERE project_id=$1 AND archived_at IS NULL",
        )
        .bind(project)
        .fetch_one(&mut *conn)
        .await?;
        if count >= 100 {
            return Err(CoreError::Conflict.into());
        }
        sqlx::query_scalar(
            "INSERT INTO scenarios (workspace_id,project_id,name,created_by)
                    VALUES ($1,$2,$3,$4) RETURNING id",
        )
        .bind(who.workspace_id)
        .bind(project)
        .bind(name)
        .bind(who.member_id)
        .fetch_one(&mut *conn)
        .await?
    };
    for (position, change) in changes.iter().enumerate() {
        let (kind, item, op, before) = match *change {
            Change::Task { task_id, .. } => (
                "task",
                task_id,
                "set",
                plan.tasks
                    .iter()
                    .find(|t| t.id == task_id)
                    .and_then(|t| t.version),
            ),
            Change::Dependency { from, to, remove } => {
                let link = plan.links.iter().find(|l| l.from == from && l.to == to);
                (
                    "dependency",
                    link.map_or_else(Uuid::new_v4, |l| l.id),
                    if remove { "remove" } else { "set" },
                    link.map(|l| l.version),
                )
            }
        };
        sqlx::query(
            "INSERT INTO scenario_changes (workspace_id,scenario_id,position,item_kind,item_id,
                    operation,before_version,payload)
                    VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
        )
        .bind(who.workspace_id)
        .bind(id)
        .bind(position as i32)
        .bind(kind)
        .bind(item)
        .bind(op)
        .bind(before)
        .bind(Json(change))
        .execute(&mut *conn)
        .await?;
    }
    Ok(saved(conn, project, Some(id))
        .await?
        .pop()
        .ok_or(CoreError::NotFound)?)
}
