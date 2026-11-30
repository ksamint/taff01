//! Dashboards across projects (plan 0006 G5, spec projects.md PR-DB). A
//! private dashboard is its owner's; a shared one is visible to the whole
//! organization and edited by its owner or an admin. Every figure is read
//! again with the viewer's own access: a project the viewer cannot read is
//! counted as hidden and never shown.
use crate::{Db, MutationActor, task_criteria::person, write::database_error};
use chrono::{DateTime, NaiveDate, Utc};
use sqlx::PgConnection;
use std::collections::{BTreeMap, BTreeSet};
use taff_contract::{
    Dashboard, DashboardData, DashboardEdit, DashboardInput, DashboardMilestone, DashboardProject,
    DashboardRisk, DashboardWidget,
};
use taff_domain::{Actor, CoreError, Result, Role};
use uuid::Uuid;

const COLUMNS: &str = "id, workspace_id, owner_id, name, shared, widgets, project_ids, updated_at";

#[derive(sqlx::FromRow)]
struct Row {
    id: Uuid,
    workspace_id: Uuid,
    owner_id: Uuid,
    name: String,
    shared: bool,
    widgets: Vec<String>,
    project_ids: Vec<Uuid>,
    updated_at: DateTime<Utc>,
}

fn widget(name: &str) -> Option<DashboardWidget> {
    Some(match name {
        "status" => DashboardWidget::Status,
        "risk" => DashboardWidget::Risk,
        "budget" => DashboardWidget::Budget,
        "milestones" => DashboardWidget::Milestones,
        _ => return None,
    })
}

fn widget_name(widget: DashboardWidget) -> &'static str {
    match widget {
        DashboardWidget::Status => "status",
        DashboardWidget::Risk => "risk",
        DashboardWidget::Budget => "budget",
        DashboardWidget::Milestones => "milestones",
    }
}

impl From<Row> for Dashboard {
    fn from(row: Row) -> Self {
        Self {
            id: row.id,
            workspace_id: row.workspace_id,
            owner_id: row.owner_id,
            name: row.name,
            shared: row.shared,
            widgets: row.widgets.iter().filter_map(|name| widget(name)).collect(),
            project_ids: row.project_ids,
            updated_at: row.updated_at,
        }
    }
}

struct Choice {
    name: String,
    widgets: Vec<String>,
    project_ids: Vec<Uuid>,
}

/// Name 1–80 characters, one to four distinct widgets, at most 50 distinct projects.
fn validate(name: &str, widgets: &[DashboardWidget], projects: &[Uuid]) -> Result<Choice> {
    let trimmed =
        name.trim_matches(|c: char| c == '\u{feff}' || (c.is_whitespace() && c != '\u{0085}'));
    let unique_widgets: BTreeSet<_> = widgets.iter().copied().collect();
    let unique_projects: BTreeSet<_> = projects.iter().copied().collect();
    if trimmed.is_empty()
        || trimmed.chars().count() > 80
        || trimmed.contains('\0')
        || widgets.is_empty()
        || unique_widgets.len() != widgets.len()
        || unique_projects.len() != projects.len()
        || projects.len() > 50
    {
        return Err(CoreError::InvalidInput);
    }
    Ok(Choice {
        name: trimmed.to_owned(),
        widgets: widgets
            .iter()
            .map(|item| widget_name(*item).to_owned())
            .collect(),
        project_ids: projects.to_vec(),
    })
}

/// Chosen projects must belong to the organization; access is checked on read.
async fn require_projects(
    connection: &mut PgConnection,
    workspace_id: Uuid,
    projects: &[Uuid],
) -> Result<()> {
    if projects.is_empty() {
        return Ok(());
    }
    let found: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM projects WHERE workspace_id = $1 AND id = ANY($2)",
    )
    .bind(workspace_id)
    .bind(projects)
    .fetch_one(connection)
    .await
    .map_err(database_error)?;
    if found == projects.len() as i64 {
        Ok(())
    } else {
        Err(CoreError::InvalidInput)
    }
}

async fn load(connection: &mut PgConnection, id: Uuid, lock: bool) -> Result<Row> {
    sqlx::query_as(&format!(
        "SELECT {COLUMNS} FROM dashboards WHERE id = $1{}",
        if lock { " FOR UPDATE" } else { "" }
    ))
    .bind(id)
    .fetch_optional(connection)
    .await
    .map_err(database_error)?
    .ok_or(CoreError::NotFound)
}

fn sees(row: &Row, member: Uuid) -> bool {
    row.shared || row.owner_id == member
}

fn edits(row: &Row, member: Uuid, actor: &Actor) -> bool {
    row.owner_id == member || (row.shared && actor.role == Role::Admin)
}

impl Db {
    /// The viewer's own dashboards and the organization's shared ones.
    pub async fn dashboards(&self, user_id: &str, workspace_id: Uuid) -> Result<Vec<Dashboard>> {
        let mut transaction = self.read_snapshot().await?;
        let rows: Vec<Row> = {
            let member: Option<Uuid> = sqlx::query_scalar(
                "SELECT members.id FROM members JOIN workspaces ON workspaces.id = members.workspace_id
                 WHERE members.workspace_id = $1 AND members.user_id = $2
                   AND members.kind = 'person' AND workspaces.archived_at IS NULL",
            )
            .bind(workspace_id)
            .bind(user_id)
            .fetch_optional(&mut *transaction)
            .await
            .map_err(database_error)?;
            let member = member.ok_or(CoreError::NotFound)?;
            sqlx::query_as(&format!(
                "SELECT {COLUMNS} FROM dashboards
                 WHERE workspace_id = $1 AND (shared OR owner_id = $2)
                 ORDER BY lower(name), id LIMIT 200"
            ))
            .bind(workspace_id)
            .bind(member)
            .fetch_all(&mut *transaction)
            .await
            .map_err(database_error)?
        };
        transaction.commit().await.map_err(database_error)?;
        Ok(rows.into_iter().map(Dashboard::from).collect())
    }

    pub async fn create_dashboard(
        &self,
        user_id: &str,
        input: DashboardInput,
    ) -> Result<Dashboard> {
        let choice = validate(&input.name, &input.widgets, &input.project_ids)?;
        self.mutate(MutationActor::Person(user_id), async move |connection| {
            let (member, actor) = person(connection, user_id, input.workspace_id).await?;
            if actor.role == Role::Guest {
                return Err(CoreError::Forbidden.into());
            }
            require_projects(connection, input.workspace_id, &choice.project_ids).await?;
            let row: Row = sqlx::query_as(&format!(
                "INSERT INTO dashboards (workspace_id, owner_id, name, shared, widgets, project_ids)
                 VALUES ($1, $2, $3, $4, $5, $6) RETURNING {COLUMNS}"
            ))
            .bind(input.workspace_id)
            .bind(member)
            .bind(&choice.name)
            .bind(input.shared)
            .bind(&choice.widgets)
            .bind(&choice.project_ids)
            .fetch_one(connection)
            .await?;
            Ok(row.into())
        })
        .await
    }

    pub async fn edit_dashboard(
        &self,
        user_id: &str,
        id: Uuid,
        input: DashboardEdit,
    ) -> Result<Dashboard> {
        let choice = validate(&input.name, &input.widgets, &input.project_ids)?;
        self.mutate(MutationActor::Person(user_id), async move |connection| {
            let row = load(connection, id, true).await?;
            let (member, actor) = person(connection, user_id, row.workspace_id).await?;
            if !sees(&row, member) {
                return Err(CoreError::NotFound.into());
            }
            if !edits(&row, member, &actor) {
                return Err(CoreError::Forbidden.into());
            }
            require_projects(connection, row.workspace_id, &choice.project_ids).await?;
            let row: Row = sqlx::query_as(&format!(
                "UPDATE dashboards SET name = $2, shared = $3, widgets = $4, project_ids = $5, updated_at = now()
                 WHERE id = $1 RETURNING {COLUMNS}"
            ))
            .bind(id)
            .bind(&choice.name)
            .bind(input.shared)
            .bind(&choice.widgets)
            .bind(&choice.project_ids)
            .fetch_one(connection)
            .await?;
            Ok(row.into())
        })
        .await
    }

    pub async fn delete_dashboard(&self, user_id: &str, id: Uuid) -> Result<()> {
        self.mutate(MutationActor::Person(user_id), async move |connection| {
            let row = load(connection, id, true).await?;
            let (member, actor) = person(connection, user_id, row.workspace_id).await?;
            if !sees(&row, member) {
                return Err(CoreError::NotFound.into());
            }
            if !edits(&row, member, &actor) {
                return Err(CoreError::Forbidden.into());
            }
            sqlx::query("DELETE FROM dashboards WHERE id = $1")
                .bind(id)
                .execute(connection)
                .await?;
            Ok(())
        })
        .await
    }

    /// One row per chosen project, each figure read with the viewer's access.
    pub async fn dashboard_data(&self, user_id: &str, id: Uuid) -> Result<DashboardData> {
        let (row, projects) = {
            let mut transaction = self.read_snapshot().await?;
            let row = load(&mut transaction, id, false).await?;
            let member: Option<Uuid> = sqlx::query_scalar(
                "SELECT members.id FROM members JOIN workspaces ON workspaces.id = members.workspace_id
                 WHERE members.workspace_id = $1 AND members.user_id = $2
                   AND members.kind = 'person' AND workspaces.archived_at IS NULL",
            )
            .bind(row.workspace_id)
            .bind(user_id)
            .fetch_optional(&mut *transaction)
            .await
            .map_err(database_error)?;
            if !member.is_some_and(|member| sees(&row, member)) {
                return Err(CoreError::NotFound);
            }
            let projects: Vec<(Uuid, String)> = sqlx::query_as(
                "SELECT id, name FROM projects
                 WHERE workspace_id = $1 AND archived = false
                   AND (cardinality($2::uuid[]) = 0 OR id = ANY($2))
                 ORDER BY lower(name), id LIMIT 50",
            )
            .bind(row.workspace_id)
            .bind(&row.project_ids)
            .fetch_all(&mut *transaction)
            .await
            .map_err(database_error)?;
            transaction.commit().await.map_err(database_error)?;
            (row, projects)
        };
        let widgets: BTreeSet<_> = row.widgets.iter().filter_map(|name| widget(name)).collect();
        let today: NaiveDate = Utc::now().date_naive();
        let mut out = Vec::new();
        let mut hidden = 0;
        for (project_id, name) in projects {
            // The milestone read is the project read check every other figure shares.
            let milestones = match self.project_milestones(user_id, project_id).await {
                Ok(value) => value,
                Err(CoreError::Forbidden | CoreError::NotFound) => {
                    hidden += 1;
                    continue;
                }
                Err(error) => return Err(error),
            };
            let tasks = if widgets.contains(&DashboardWidget::Status) {
                let counts: Vec<(String, i64)> = sqlx::query_as(
                    "SELECT status::text, count(*) FROM tasks
                     WHERE workspace_id = $1 AND project_id = $2 AND archived_at IS NULL
                     GROUP BY status",
                )
                .bind(row.workspace_id)
                .bind(project_id)
                .fetch_all(&self.pool)
                .await
                .map_err(database_error)?;
                Some(counts.into_iter().collect::<BTreeMap<_, _>>())
            } else {
                None
            };
            let risk = if widgets.contains(&DashboardWidget::Risk) {
                let model = self.project_timeline(user_id, project_id).await?;
                Some(DashboardRisk {
                    level: model["risk"]["level"].as_str().unwrap_or("low").to_owned(),
                    forecast_end: model["risk"]["forecastEnd"]
                        .as_str()
                        .and_then(|value| value.parse().ok()),
                })
            } else {
                None
            };
            let finance = if widgets.contains(&DashboardWidget::Budget) {
                match self.project_actual(user_id, project_id).await {
                    Ok(actual) => Some(actual),
                    // Finance stays with the roles that read it today.
                    Err(CoreError::Forbidden | CoreError::NotFound) => None,
                    Err(error) => return Err(error),
                }
            } else {
                None
            };
            let next_milestone = if widgets.contains(&DashboardWidget::Milestones) {
                milestones
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|item| {
                        let date: NaiveDate = item["date"].as_str()?.parse().ok()?;
                        (date >= today).then(|| DashboardMilestone {
                            name: item["name"].as_str().unwrap_or_default().to_owned(),
                            date,
                        })
                    })
                    .min_by_key(|item| item.date)
            } else {
                None
            };
            out.push(DashboardProject {
                project_id,
                name,
                tasks,
                risk,
                finance,
                next_milestone,
            });
        }
        Ok(DashboardData {
            dashboard_id: row.id,
            projects: out,
            hidden,
        })
    }
}
