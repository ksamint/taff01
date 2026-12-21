//! Saved baselines (plan 0005 T1, spec planning-time.md PT-1). A person who
//! leads the project, or an admin, saves a named, immutable copy of the
//! project's Gantt dates; whoever may read the project's timeline compares it
//! with the live plan.
//!
//! `plan_baseline:read` is the timeline's read (`workspace:read` on the
//! project's organization). `plan_baseline:save` is a human admin or the
//! project's current lead who is not a guest, on a project that is not
//! archived. Dates are read in the organization's time zone, so a baseline
//! reads the same for everyone; the zone is kept with it.
use crate::{
    Db, MutationActor,
    agent_access::require_current_agent_reader,
    collections::admin,
    task_criteria::person,
    timeline::{PlanBar, organization_zone, plan_bars},
    write::database_error,
};
use chrono::{DateTime, NaiveDate, Utc};
use sqlx::PgConnection;
use std::collections::{HashMap, HashSet};
use taff_contract::{
    AgentBaselines, BaselineChange, BaselineComparison, BaselineItemKind, BaselineSummary,
    BaselineVariance, PlanBaseline, PlanBaselineInput, ProjectBaselines,
};
use taff_domain::{Action, Actor, CoreError, ResolvedAgent, Resource, Result, Role, can};
use uuid::Uuid;

/// Baselines one project keeps, and the bars one baseline keeps.
const MAX_BASELINES: i64 = 100;
const MAX_ITEMS: usize = 10_000;

#[derive(sqlx::FromRow)]
struct BaselineRow {
    id: Uuid,
    workspace_id: Uuid,
    project_id: Uuid,
    name: String,
    time_zone: String,
    created_by: Option<Uuid>,
    created_at: DateTime<Utc>,
    item_count: i64,
}

impl From<BaselineRow> for PlanBaseline {
    fn from(row: BaselineRow) -> Self {
        Self {
            id: row.id,
            workspace_id: row.workspace_id,
            project_id: row.project_id,
            name: row.name,
            time_zone: row.time_zone,
            created_by: row.created_by,
            created_at: row.created_at,
            item_count: i32::try_from(row.item_count).unwrap_or(i32::MAX),
        }
    }
}

const SELECT: &str =
    "SELECT plan_baselines.id, plan_baselines.workspace_id, plan_baselines.project_id,
        plan_baselines.name, plan_baselines.time_zone, plan_baselines.created_by,
        plan_baselines.created_at,
        (SELECT count(*) FROM plan_baseline_items
         WHERE plan_baseline_items.baseline_id = plan_baselines.id) AS item_count
    FROM plan_baselines";

async fn baselines(connection: &mut PgConnection, project_id: Uuid) -> Result<Vec<PlanBaseline>> {
    let rows: Vec<BaselineRow> = sqlx::query_as(&format!(
        "{SELECT} WHERE plan_baselines.project_id = $1
         ORDER BY plan_baselines.created_at DESC, plan_baselines.id DESC LIMIT $2"
    ))
    .bind(project_id)
    .bind(MAX_BASELINES)
    .fetch_all(connection)
    .await
    .map_err(database_error)?;
    Ok(rows.into_iter().map(PlanBaseline::from).collect())
}

async fn baseline(connection: &mut PgConnection, id: Uuid) -> Result<PlanBaseline> {
    let row: Option<BaselineRow> =
        sqlx::query_as(&format!("{SELECT} WHERE plan_baselines.id = $1"))
            .bind(id)
            .fetch_optional(connection)
            .await
            .map_err(database_error)?;
    row.map(PlanBaseline::from).ok_or(CoreError::NotFound)
}

/// A project and the person reading it.
pub(crate) struct ProjectReader {
    pub(crate) workspace_id: Uuid,
    pub(crate) member_id: Uuid,
    pub(crate) actor: Actor,
    pub(crate) lead_id: Option<Uuid>,
    pub(crate) archived: bool,
}

/// The person may read the project's timeline; a person of another
/// organization is told the project does not exist.
pub(crate) async fn reader(
    connection: &mut PgConnection,
    user_id: &str,
    project_id: Uuid,
) -> Result<ProjectReader> {
    let project: Option<(Uuid, Option<Uuid>, bool)> = sqlx::query_as(
        "SELECT workspace_id, lead_id, archived FROM projects WHERE id = $1 FOR SHARE",
    )
    .bind(project_id)
    .fetch_optional(&mut *connection)
    .await
    .map_err(database_error)?;
    let (workspace_id, lead_id, archived) = project.ok_or(CoreError::NotFound)?;
    let (member_id, actor) = person(connection, user_id, workspace_id)
        .await
        .map_err(|_| CoreError::NotFound)?;
    if !can(
        Some(&actor),
        Action::WorkspaceRead,
        &workspace(workspace_id),
    ) {
        return Err(CoreError::NotFound);
    }
    Ok(ProjectReader {
        workspace_id,
        member_id,
        actor,
        lead_id,
        archived,
    })
}

fn workspace(workspace_id: Uuid) -> Resource {
    Resource {
        workspace_id: Some(workspace_id.to_string()),
        ..Resource::default()
    }
}

/// `plan_baseline:save`: a human admin or the project's lead who is not a guest.
pub(crate) fn saves(reader: &ProjectReader) -> bool {
    !reader.archived
        && (admin(&reader.actor, reader.workspace_id)
            || (reader.actor.role != Role::Guest && reader.lead_id == Some(reader.member_id)))
}

/// Trimmed as JavaScript `trim()` trims, then 1 to 80 characters.
fn name(value: &str) -> Result<String> {
    let value =
        value.trim_matches(|c: char| c == '\u{feff}' || (c.is_whitespace() && c != '\u{0085}'));
    if value.is_empty() || value.chars().count() > 80 || value.contains('\0') {
        Err(CoreError::InvalidInput)
    } else {
        Ok(value.to_owned())
    }
}

/// A label as the item check accepts it: 1 to 500 characters.
fn label(value: &str) -> String {
    let value: String = value.chars().take(500).collect();
    if value.trim().is_empty() {
        "—".to_owned()
    } else {
        value
    }
}

#[derive(sqlx::FromRow)]
struct ItemRow {
    item_kind: String,
    source_id: Uuid,
    label: String,
    start_date: Option<NaiveDate>,
    finish_date: Option<NaiveDate>,
}

fn days(later: Option<NaiveDate>, earlier: Option<NaiveDate>) -> Option<i32> {
    later
        .zip(earlier)
        .and_then(|(later, earlier)| i32::try_from((later - earlier).num_days()).ok())
}

/// The baseline set against the live bars: live bars in Gantt order, then
/// the removed ones in baseline order.
fn compare(
    baseline: PlanBaseline,
    saved: Vec<ItemRow>,
    live: Vec<PlanBar>,
) -> Result<BaselineComparison> {
    let invalid = || CoreError::Other(anyhow::anyhow!("invalid baseline item"));
    let mut kept: HashMap<(BaselineItemKind, Uuid), &ItemRow> = HashMap::new();
    for item in &saved {
        let kind = BaselineItemKind::parse(&item.item_kind).ok_or_else(invalid)?;
        kept.insert((kind, item.source_id), item);
    }
    let mut seen = HashSet::new();
    let mut items = Vec::with_capacity(live.len() + saved.len());
    for bar in live {
        seen.insert((bar.kind, bar.source_id));
        let before = kept.get(&(bar.kind, bar.source_id));
        let (baseline_start, baseline_finish) = before
            .map(|item| (item.start_date, item.finish_date))
            .unwrap_or_default();
        let change = match (before, bar.start, baseline_start) {
            (None, _, _) => BaselineChange::Added,
            (Some(_), None, _) => BaselineChange::Unscheduled,
            (Some(_), Some(_), None) => BaselineChange::Scheduled,
            (Some(_), Some(start), Some(was)) if start == was && bar.finish == baseline_finish => {
                BaselineChange::Unchanged
            }
            (Some(_), Some(_), Some(_)) => BaselineChange::Moved,
        };
        items.push(BaselineVariance {
            kind: bar.kind,
            source_id: bar.source_id,
            label: label(&bar.label),
            baseline_start,
            baseline_finish,
            live_start: bar.start,
            live_finish: bar.finish,
            start_variance_days: days(bar.start, baseline_start),
            finish_variance_days: days(bar.finish, baseline_finish),
            change,
        });
    }
    for item in &saved {
        let kind = BaselineItemKind::parse(&item.item_kind).ok_or_else(invalid)?;
        if seen.contains(&(kind, item.source_id)) {
            continue;
        }
        items.push(BaselineVariance {
            kind,
            source_id: item.source_id,
            label: item.label.clone(),
            baseline_start: item.start_date,
            baseline_finish: item.finish_date,
            live_start: None,
            live_finish: None,
            start_variance_days: None,
            finish_variance_days: None,
            change: BaselineChange::Removed,
        });
    }
    let count = |change: BaselineChange| {
        i32::try_from(items.iter().filter(|item| item.change == change).count()).unwrap_or(i32::MAX)
    };
    let summary = BaselineSummary {
        moved: count(BaselineChange::Moved),
        added: count(BaselineChange::Added),
        removed: count(BaselineChange::Removed),
        unscheduled: count(BaselineChange::Unscheduled),
        finish_variance_days: days(
            items.iter().filter_map(|item| item.live_finish).max(),
            saved.iter().filter_map(|item| item.finish_date).max(),
        ),
    };
    Ok(BaselineComparison {
        baseline,
        summary,
        items,
    })
}

async fn comparison(
    connection: &mut PgConnection,
    baseline: PlanBaseline,
    actor: Actor,
) -> Result<BaselineComparison> {
    let saved: Vec<ItemRow> = sqlx::query_as(
        "SELECT item_kind, source_id, label, start_date, finish_date
         FROM plan_baseline_items WHERE baseline_id = $1 ORDER BY position",
    )
    .bind(baseline.id)
    .fetch_all(&mut *connection)
    .await
    .map_err(database_error)?;
    let live = plan_bars(
        connection,
        baseline.workspace_id,
        baseline.project_id,
        actor,
        &baseline.time_zone,
    )
    .await?;
    compare(baseline, saved, live)
}

impl Db {
    /// A project's baselines, newest first, for whoever may read its timeline.
    pub async fn project_baselines(
        &self,
        user_id: &str,
        project_id: Uuid,
    ) -> Result<ProjectBaselines> {
        let mut transaction = self.begin().await?;
        let reader = reader(&mut transaction, user_id, project_id).await?;
        let list = baselines(&mut transaction, project_id).await?;
        transaction.commit().await.map_err(database_error)?;
        Ok(ProjectBaselines {
            baselines: list,
            can_save: saves(&reader),
        })
    }

    /// One baseline set against the project's live Gantt.
    pub async fn baseline_comparison(&self, user_id: &str, id: Uuid) -> Result<BaselineComparison> {
        let mut transaction = self.begin().await?;
        let found = baseline(&mut transaction, id).await?;
        let (_, actor) = person(&mut transaction, user_id, found.workspace_id)
            .await
            .map_err(|_| CoreError::NotFound)?;
        if !can(
            Some(&actor),
            Action::WorkspaceRead,
            &workspace(found.workspace_id),
        ) {
            return Err(CoreError::NotFound);
        }
        let result = comparison(&mut transaction, found, actor).await?;
        transaction.commit().await.map_err(database_error)?;
        Ok(result)
    }

    /// The project's baselines and the newest one against the live plan, for
    /// an agent of its organization (`projects.baselines.list`).
    pub async fn agent_project_baselines(
        &self,
        agent: &ResolvedAgent,
        project_id: Uuid,
    ) -> Result<AgentBaselines> {
        let mut transaction = self.read_snapshot().await?;
        let actor = require_current_agent_reader(&mut transaction, agent).await?;
        let workspace_id: Uuid =
            sqlx::query_scalar("SELECT workspace_id FROM projects WHERE id = $1")
                .bind(project_id)
                .fetch_optional(&mut *transaction)
                .await
                .map_err(database_error)?
                .ok_or(CoreError::Forbidden)?;
        if !can(
            Some(&actor),
            Action::WorkspaceRead,
            &workspace(workspace_id),
        ) {
            return Err(CoreError::Forbidden);
        }
        let list = baselines(&mut transaction, project_id).await?;
        let latest = match list.first() {
            Some(newest) => {
                let newest = baseline(&mut transaction, newest.id).await?;
                Some(comparison(&mut transaction, newest, actor).await?)
            }
            None => None,
        };
        transaction.commit().await.map_err(database_error)?;
        Ok(AgentBaselines {
            baselines: list,
            latest,
        })
    }

    /// The project's lead or an admin saves the Gantt as it stands now.
    pub async fn save_baseline(
        &self,
        user_id: &str,
        input: PlanBaselineInput,
    ) -> Result<PlanBaseline> {
        let name = name(&input.name)?;
        let project_id = input.project_id;
        self.mutate(MutationActor::Person(user_id), async move |connection| {
            let reader = reader(connection, user_id, project_id).await?;
            if !saves(&reader) {
                return Err(if reader.archived {
                    CoreError::Conflict
                } else {
                    CoreError::Forbidden
                }
                .into());
            }
            sqlx::query(
                "SELECT pg_advisory_xact_lock(hashtextextended('taff:baselines:' || $1::text, 0))",
            )
            .bind(project_id)
            .execute(&mut *connection)
            .await?;
            let count: i64 =
                sqlx::query_scalar("SELECT count(*) FROM plan_baselines WHERE project_id = $1")
                    .bind(project_id)
                    .fetch_one(&mut *connection)
                    .await?;
            if count >= MAX_BASELINES {
                return Err(CoreError::Conflict.into());
            }
            let time_zone = organization_zone(connection, reader.workspace_id).await?;
            let bars = plan_bars(
                connection,
                reader.workspace_id,
                project_id,
                reader.actor.clone(),
                &time_zone,
            )
            .await?;
            if bars.len() > MAX_ITEMS {
                return Err(CoreError::InvalidInput.into());
            }
            let id: Uuid = sqlx::query_scalar(
                "INSERT INTO plan_baselines (workspace_id, project_id, name, time_zone, created_by)
                 VALUES ($1, $2, $3, $4, $5) RETURNING id",
            )
            .bind(reader.workspace_id)
            .bind(project_id)
            .bind(&name)
            .bind(&time_zone)
            .bind(reader.member_id)
            .fetch_one(&mut *connection)
            .await?;
            let kinds: Vec<&str> = bars.iter().map(|bar| bar.kind.as_str()).collect();
            let sources: Vec<Uuid> = bars.iter().map(|bar| bar.source_id).collect();
            let labels: Vec<String> = bars.iter().map(|bar| label(&bar.label)).collect();
            let starts: Vec<Option<NaiveDate>> = bars.iter().map(|bar| bar.start).collect();
            let finishes: Vec<Option<NaiveDate>> = bars.iter().map(|bar| bar.finish).collect();
            sqlx::query(
                "INSERT INTO plan_baseline_items
                     (workspace_id, baseline_id, item_kind, source_id, label, start_date,
                      finish_date, position)
                 SELECT $1, $2, item.kind, item.source, item.label, item.start, item.finish,
                        (item.ordinality - 1)::int
                 FROM unnest($3::text[], $4::uuid[], $5::text[], $6::date[], $7::date[])
                      WITH ORDINALITY AS item(kind, source, label, start, finish, ordinality)",
            )
            .bind(reader.workspace_id)
            .bind(id)
            .bind(&kinds)
            .bind(&sources)
            .bind(&labels)
            .bind(&starts)
            .bind(&finishes)
            .execute(&mut *connection)
            .await?;
            Ok(baseline(connection, id).await?)
        })
        .await
    }
}
