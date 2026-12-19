//! Plan 0005 T2 (spec planning-time.md PT-2): one read-only Gantt over several
//! projects, a team or a collection. Each project is the live timeline model
//! its own page shows, without finance; nothing is stored. Projects outside
//! the organization, archived or not linked contribute nothing.
use crate::{
    Db,
    agent_access::require_current_agent_reader,
    collections::reads,
    project_phases::read_project_phases,
    task_criteria::person,
    timeline::{civil_today, organization_zone, plan_model},
    write::database_error,
};
use chrono::NaiveDate;
use serde_json::Value;
use sqlx::PgConnection;
use std::collections::HashSet;
use taff_contract::{
    BaselineItemKind, CombinedTimeline, CombinedTimelineDependency, CombinedTimelineEnd,
    CombinedTimelineItem, CombinedTimelinePhase, CombinedTimelineProject, TimelineScope,
    TimelineScopeKind,
};
use taff_domain::{Action, Actor, CoreError, ResolvedAgent, Resource, Result, can};
use uuid::Uuid;

/// At most this many projects in one combined timeline.
pub const TIMELINE_PROJECT_LIMIT: usize = 50;

/// What a combined timeline is read for.
#[derive(Clone, Debug)]
pub enum TimelineSelection {
    Projects(Vec<Uuid>),
    Team(Uuid),
    Collection(Uuid),
}

fn workspace(workspace_id: Uuid) -> Resource {
    Resource {
        workspace_id: Some(workspace_id.to_string()),
        ..Resource::default()
    }
}

fn invalid() -> CoreError {
    CoreError::Other(anyhow::anyhow!("invalid timeline model"))
}

fn date(value: &Value) -> Result<NaiveDate> {
    value
        .as_str()
        .and_then(|text| NaiveDate::parse_from_str(text, "%Y-%m-%d").ok())
        .ok_or_else(invalid)
}

fn optional_date(value: &Value) -> Result<Option<NaiveDate>> {
    if value.is_null() {
        Ok(None)
    } else {
        date(value).map(Some)
    }
}

fn id(value: &Value) -> Result<Uuid> {
    value
        .as_str()
        .and_then(|text| Uuid::parse_str(text).ok())
        .ok_or_else(invalid)
}

fn kind(value: &Value) -> Result<BaselineItemKind> {
    value
        .as_str()
        .and_then(BaselineItemKind::parse)
        .ok_or_else(invalid)
}

fn number(value: &Value) -> i32 {
    value
        .as_i64()
        .and_then(|number| i32::try_from(number).ok())
        .unwrap_or(0)
}

fn end(value: &Value) -> Result<CombinedTimelineEnd> {
    Ok(CombinedTimelineEnd {
        kind: kind(&value["kind"])?,
        id: id(&value["id"])?,
    })
}

/// The contract view of one project's timeline model.
fn project(
    project_id: Uuid,
    name: String,
    model: &Value,
    phases: Vec<CombinedTimelinePhase>,
) -> Result<CombinedTimelineProject> {
    let mut items = Vec::new();
    for item in model["items"].as_array().ok_or_else(invalid)? {
        let (start, finish) = (date(&item["start"])?, date(&item["end"])?);
        items.push(CombinedTimelineItem {
            kind: kind(&item["kind"])?,
            id: id(&item["id"])?,
            title: item["title"].as_str().ok_or_else(invalid)?.to_owned(),
            parent_id: if item["parentId"].is_null() {
                None
            } else {
                Some(id(&item["parentId"])?)
            },
            depth: number(&item["depth"]),
            start: start.min(finish),
            end: start.max(finish),
            planned: item["planned"].as_bool().unwrap_or(false),
            progress: number(&item["progress"]).clamp(0, 100),
            status: item["status"].as_str().map(str::to_owned),
            critical: item["critical"].as_bool().unwrap_or(false),
            behind_days: number(&item["behindDays"]).max(0),
        });
    }
    let mut dependencies = Vec::new();
    for dependency in model["dependencies"].as_array().ok_or_else(invalid)? {
        dependencies.push(CombinedTimelineDependency {
            id: id(&dependency["id"])?,
            from: end(&dependency["from"])?,
            to: end(&dependency["to"])?,
            conflict: dependency["conflict"].as_bool().unwrap_or(false),
        });
    }
    let risk = &model["risk"];
    Ok(CombinedTimelineProject {
        id: project_id,
        name,
        risk: risk["level"].as_str().unwrap_or("low").to_owned(),
        start: optional_date(&risk["start"])?,
        planned_end: optional_date(&risk["plannedEnd"])?,
        forecast_end: optional_date(&risk["forecastEnd"])?,
        slip_days: number(&risk["slipDays"]),
        items,
        dependencies,
        phases,
    })
}

/// The selection's scope and its readable, active projects in view order,
/// with whether more were left out.
async fn chosen(
    connection: &mut PgConnection,
    actor: &Actor,
    workspace_id: Uuid,
    selection: &TimelineSelection,
) -> Result<(TimelineScope, Vec<(Uuid, String)>, bool)> {
    let limit = TIMELINE_PROJECT_LIMIT as i64 + 1;
    let (scope, mut projects) = match selection {
        TimelineSelection::Projects(ids) => {
            let mut seen = HashSet::new();
            let ids: Vec<Uuid> = ids.iter().copied().filter(|id| seen.insert(*id)).collect();
            if ids.is_empty() || ids.len() > TIMELINE_PROJECT_LIMIT {
                return Err(CoreError::InvalidInput);
            }
            let rows: Vec<(Uuid, String)> = sqlx::query_as(
                "SELECT projects.id, projects.name
                 FROM unnest($2::uuid[]) WITH ORDINALITY AS chosen(id, position)
                 JOIN projects ON projects.workspace_id = $1 AND projects.id = chosen.id
                              AND projects.archived = false
                 ORDER BY chosen.position",
            )
            .bind(workspace_id)
            .bind(&ids)
            .fetch_all(&mut *connection)
            .await
            .map_err(database_error)?;
            (
                TimelineScope {
                    kind: TimelineScopeKind::Projects,
                    id: None,
                    name: None,
                },
                rows,
            )
        }
        TimelineSelection::Team(team_id) => {
            // Teams are not shown to guests, so neither is a team's timeline.
            if !reads(actor, workspace_id) {
                return Err(CoreError::Forbidden);
            }
            let name: String = sqlx::query_scalar(
                "SELECT name FROM teams
                 WHERE workspace_id = $1 AND id = $2 AND archived_at IS NULL",
            )
            .bind(workspace_id)
            .bind(team_id)
            .fetch_optional(&mut *connection)
            .await
            .map_err(database_error)?
            .ok_or(CoreError::NotFound)?;
            let rows: Vec<(Uuid, String)> = sqlx::query_as(
                "SELECT projects.id, projects.name
                 FROM project_teams
                 JOIN projects ON projects.workspace_id = project_teams.workspace_id
                              AND projects.id = project_teams.project_id
                              AND projects.archived = false
                 WHERE project_teams.workspace_id = $1 AND project_teams.team_id = $2
                 ORDER BY lower(projects.name), projects.id
                 LIMIT $3",
            )
            .bind(workspace_id)
            .bind(team_id)
            .bind(limit)
            .fetch_all(&mut *connection)
            .await
            .map_err(database_error)?;
            (
                TimelineScope {
                    kind: TimelineScopeKind::Team,
                    id: Some(*team_id),
                    name: Some(name),
                },
                rows,
            )
        }
        TimelineSelection::Collection(collection_id) => {
            if !reads(actor, workspace_id) {
                return Err(CoreError::Forbidden);
            }
            let name: String = sqlx::query_scalar(
                "SELECT name FROM collections
                 WHERE workspace_id = $1 AND id = $2 AND archived_at IS NULL",
            )
            .bind(workspace_id)
            .bind(collection_id)
            .fetch_optional(&mut *connection)
            .await
            .map_err(database_error)?
            .ok_or(CoreError::NotFound)?;
            // The collection and its active collections inside it, as its totals count.
            let rows: Vec<(Uuid, String)> = sqlx::query_as(
                "WITH RECURSIVE tree (id) AS (
                     SELECT $2::uuid
                     UNION
                     SELECT child.id FROM tree
                     JOIN collections child ON child.workspace_id = $1 AND child.parent_id = tree.id
                                           AND child.archived_at IS NULL
                 )
                 SELECT projects.id, projects.name
                 FROM projects
                 WHERE projects.workspace_id = $1 AND projects.archived = false
                   AND EXISTS (
                       SELECT 1 FROM collection_projects
                       JOIN tree ON tree.id = collection_projects.collection_id
                       WHERE collection_projects.workspace_id = $1
                         AND collection_projects.project_id = projects.id
                   )
                 ORDER BY lower(projects.name), projects.id
                 LIMIT $3",
            )
            .bind(workspace_id)
            .bind(collection_id)
            .bind(limit)
            .fetch_all(&mut *connection)
            .await
            .map_err(database_error)?;
            (
                TimelineScope {
                    kind: TimelineScopeKind::Collection,
                    id: Some(*collection_id),
                    name: Some(name),
                },
                rows,
            )
        }
    };
    let truncated = projects.len() > TIMELINE_PROJECT_LIMIT;
    projects.truncate(TIMELINE_PROJECT_LIMIT);
    Ok((scope, projects, truncated))
}

async fn combined(
    connection: &mut PgConnection,
    actor: Actor,
    workspace_id: Uuid,
    selection: &TimelineSelection,
    time_zone: String,
) -> Result<CombinedTimeline> {
    if !can(
        Some(&actor),
        Action::WorkspaceRead,
        &workspace(workspace_id),
    ) {
        return Err(CoreError::Forbidden);
    }
    let (scope, chosen, truncated) = chosen(connection, &actor, workspace_id, selection).await?;
    let mut projects = Vec::with_capacity(chosen.len());
    let mut today = None;
    for (project_id, name) in chosen {
        let model = plan_model(
            connection,
            workspace_id,
            project_id,
            actor.clone(),
            &time_zone,
        )
        .await?;
        today.get_or_insert(date(&model["today"])?);
        let phases = read_project_phases(connection, workspace_id, project_id)
            .await?
            .into_iter()
            .map(|phase| CombinedTimelinePhase {
                id: phase.id,
                name: phase.name,
                start: phase.start,
                end: phase.end,
            })
            .collect();
        projects.push(project(project_id, name, &model, phases)?);
    }
    let today = match today {
        Some(today) => today,
        None => civil_today(&time_zone)?,
    };
    let days = projects.iter().flat_map(|project| {
        project
            .items
            .iter()
            .map(|item| (item.start, item.end))
            .chain(project.phases.iter().map(|phase| (phase.start, phase.end)))
    });
    let start = days.clone().map(|(start, _)| start).min();
    let end = days.map(|(_, end)| end).max();
    Ok(CombinedTimeline {
        workspace_id,
        today,
        time_zone,
        scope,
        start,
        end,
        projects,
        truncated,
    })
}

impl Db {
    /// The combined timeline a person reads, in their own time zone as on each
    /// project's timeline. Guests read a list of projects, not a team or a
    /// collection.
    pub async fn combined_timeline(
        &self,
        user_id: &str,
        workspace_id: Uuid,
        selection: TimelineSelection,
    ) -> Result<CombinedTimeline> {
        let mut transaction = self.begin().await?;
        let (_, actor) = person(&mut transaction, user_id, workspace_id).await?;
        let time_zone: String = sqlx::query_scalar("SELECT tz FROM users WHERE id = $1")
            .bind(user_id)
            .fetch_optional(&mut *transaction)
            .await
            .map_err(database_error)?
            .ok_or(CoreError::Unauthorized)?;
        let timeline =
            combined(&mut transaction, actor, workspace_id, &selection, time_zone).await?;
        transaction.commit().await.map_err(database_error)?;
        Ok(timeline)
    }

    /// The combined timeline for an agent of the organization
    /// (`timelines.read`), in the organization's time zone.
    pub async fn agent_combined_timeline(
        &self,
        agent: &ResolvedAgent,
        selection: TimelineSelection,
    ) -> Result<CombinedTimeline> {
        let mut transaction = self.read_snapshot().await?;
        let actor = require_current_agent_reader(&mut transaction, agent).await?;
        let workspace_id =
            Uuid::parse_str(&actor.workspace_id).map_err(|error| CoreError::Other(error.into()))?;
        let time_zone = organization_zone(&mut transaction, workspace_id).await?;
        let timeline =
            combined(&mut transaction, actor, workspace_id, &selection, time_zone).await?;
        transaction.commit().await.map_err(database_error)?;
        Ok(timeline)
    }
}
