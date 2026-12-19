//! Hill positions (plan 0005 T5, spec planning-time.md PT-5). A phase or a
//! parent task of a project stands somewhere on the hill: 0 to 50 while the
//! work is still being figured out, 50 to 100 while it is being done. Each
//! move appends a point; nothing edits or deletes the history. A target whose
//! two latest points are the same is flagged as stale.
//!
//! `hill_point:read` is the timeline's read (`workspace:read` on the
//! project's organization). `hill_point:move` on a phase is the baseline
//! save rule (a human admin, or the project's lead who is not a guest); on a
//! parent task it is `task:edit` for a person who is not a guest (an admin or
//! the task's owner). Nothing moves on an archived project; agents only read.
use crate::{
    Db, MutationActor,
    agent_access::require_current_agent_reader,
    plan_baselines::{ProjectReader, reader, saves},
    write::database_error,
};
use chrono::{DateTime, Utc};
use sqlx::PgConnection;
use std::collections::HashMap;
use taff_contract::{HillMove, HillPoint, HillTarget, HillTargetKind, ProjectHill};
use taff_domain::{Action, Actor, CoreError, ResolvedAgent, Resource, Result, Role, can};
use uuid::Uuid;

/// Points each target shows, newest first.
const HISTORY: i64 = 20;
/// Parent tasks one hill shows.
const MAX_TASKS: i64 = 500;

#[derive(sqlx::FromRow)]
struct PhaseRow {
    id: Uuid,
    name: String,
}

#[derive(sqlx::FromRow)]
struct TaskRow {
    id: Uuid,
    number: i32,
    title: String,
    owner_id: Uuid,
    worker_id: Option<Uuid>,
}

#[derive(sqlx::FromRow)]
struct PointRow {
    target: Uuid,
    id: Uuid,
    position: i32,
    moved_by: Option<Uuid>,
    created_at: DateTime<Utc>,
    total: i64,
}

/// Who reads the hill, and whether they may move what is on it.
enum Mover<'a> {
    Person(&'a ProjectReader),
    Agent,
}

impl Mover<'_> {
    fn phase(&self) -> bool {
        matches!(self, Self::Person(reader) if saves(reader))
    }

    fn task(&self, task: &TaskRow) -> bool {
        let Self::Person(reader) = self else {
            return false;
        };
        !reader.archived
            && reader.actor.role != Role::Guest
            && can(
                Some(&reader.actor),
                Action::TaskEdit,
                &Resource {
                    workspace_id: Some(reader.workspace_id.to_string()),
                    task_id: Some(task.id.to_string()),
                    owner_id: Some(task.owner_id.to_string()),
                    worker_id: task.worker_id.map(|id| id.to_string()),
                    ..Resource::default()
                },
            )
    }
}

const PARENT_TASKS: &str = "SELECT tasks.id, tasks.number, tasks.title, tasks.owner_id,
        tasks.worker_id
     FROM tasks
     WHERE tasks.workspace_id = $1 AND tasks.project_id = $2 AND tasks.archived_at IS NULL
       AND EXISTS (SELECT 1 FROM tasks AS child
                   WHERE child.workspace_id = tasks.workspace_id AND child.parent_id = tasks.id
                     AND child.archived_at IS NULL)";

/// The latest points of each target, newest first, with each target's count.
async fn points(
    connection: &mut PgConnection,
    column: &str,
    ids: &[Uuid],
) -> Result<HashMap<Uuid, (i64, Vec<HillPoint>)>> {
    if ids.is_empty() {
        return Ok(HashMap::new());
    }
    let rows: Vec<PointRow> = sqlx::query_as(&format!(
        "SELECT target, id, position, moved_by, created_at, total FROM (
           SELECT {column} AS target, id, position, moved_by, created_at,
                  row_number() OVER (PARTITION BY {column} ORDER BY created_at DESC, id DESC) AS rank,
                  count(*) OVER (PARTITION BY {column}) AS total
           FROM hill_points WHERE {column} = ANY($1)
         ) AS ranked WHERE rank <= $2 ORDER BY target, rank"
    ))
    .bind(ids)
    .bind(HISTORY)
    .fetch_all(connection)
    .await
    .map_err(database_error)?;
    let mut grouped: HashMap<Uuid, (i64, Vec<HillPoint>)> = HashMap::new();
    for row in rows {
        let entry = grouped.entry(row.target).or_insert((row.total, Vec::new()));
        entry.1.push(HillPoint {
            id: row.id,
            position: row.position,
            moved_by: row.moved_by,
            created_at: row.created_at,
        });
    }
    Ok(grouped)
}

fn target(
    kind: HillTargetKind,
    id: Uuid,
    name: String,
    can_move: bool,
    found: Option<(i64, Vec<HillPoint>)>,
) -> HillTarget {
    let (total, history) = found.unwrap_or_default();
    HillTarget {
        kind,
        id,
        name,
        position: history.first().map(|point| point.position),
        stale: history.len() >= 2 && history[0].position == history[1].position,
        point_count: i32::try_from(total).unwrap_or(i32::MAX),
        can_move,
        history,
    }
}

/// The project's phases in order, then its parent tasks by number.
async fn hill(
    connection: &mut PgConnection,
    workspace_id: Uuid,
    project_id: Uuid,
    mover: &Mover<'_>,
) -> Result<ProjectHill> {
    let phases: Vec<PhaseRow> = sqlx::query_as(
        "SELECT id, name FROM project_phases
         WHERE workspace_id = $1 AND project_id = $2 ORDER BY position, id",
    )
    .bind(workspace_id)
    .bind(project_id)
    .fetch_all(&mut *connection)
    .await
    .map_err(database_error)?;
    let tasks: Vec<TaskRow> =
        sqlx::query_as(&format!("{PARENT_TASKS} ORDER BY tasks.number LIMIT $3"))
            .bind(workspace_id)
            .bind(project_id)
            .bind(MAX_TASKS)
            .fetch_all(&mut *connection)
            .await
            .map_err(database_error)?;
    let phase_ids: Vec<Uuid> = phases.iter().map(|phase| phase.id).collect();
    let task_ids: Vec<Uuid> = tasks.iter().map(|task| task.id).collect();
    let mut phase_points = points(connection, "project_phase_id", &phase_ids).await?;
    let mut task_points = points(connection, "task_id", &task_ids).await?;
    let can_move_phase = mover.phase();
    let mut targets: Vec<HillTarget> = phases
        .into_iter()
        .map(|phase| {
            let found = phase_points.remove(&phase.id);
            target(
                HillTargetKind::Phase,
                phase.id,
                phase.name,
                can_move_phase,
                found,
            )
        })
        .collect();
    targets.extend(tasks.into_iter().map(|task| {
        let can_move = mover.task(&task);
        let found = task_points.remove(&task.id);
        target(
            HillTargetKind::Task,
            task.id,
            format!("#{} {}", task.number, task.title),
            can_move,
            found,
        )
    }));
    Ok(ProjectHill {
        project_id,
        targets,
    })
}

/// Which target a move or a read names, and the project it belongs to.
enum Target {
    Phase(Uuid),
    Task(Uuid),
}

impl Target {
    fn parse(phase_id: Option<Uuid>, task_id: Option<Uuid>) -> Result<Self> {
        match (phase_id, task_id) {
            (Some(phase), None) => Ok(Self::Phase(phase)),
            (None, Some(task)) => Ok(Self::Task(task)),
            _ => Err(CoreError::InvalidInput),
        }
    }

    fn id(&self) -> Uuid {
        match self {
            Self::Phase(id) | Self::Task(id) => *id,
        }
    }

    /// The target's project; a task outside any project, or one with no live
    /// subtask, is not on a hill.
    async fn project(&self, connection: &mut PgConnection) -> Result<Uuid> {
        match self {
            Self::Phase(id) => {
                sqlx::query_scalar("SELECT project_id FROM project_phases WHERE id = $1")
                    .bind(id)
                    .fetch_optional(connection)
                    .await
                    .map_err(database_error)?
                    .ok_or(CoreError::NotFound)
            }
            Self::Task(id) => {
                let row: Option<(Option<Uuid>, bool)> = sqlx::query_as(
                    "SELECT tasks.project_id, EXISTS (
                         SELECT 1 FROM tasks AS child
                         WHERE child.workspace_id = tasks.workspace_id
                           AND child.parent_id = tasks.id AND child.archived_at IS NULL)
                     FROM tasks WHERE tasks.id = $1 AND tasks.archived_at IS NULL",
                )
                .bind(id)
                .fetch_optional(connection)
                .await
                .map_err(database_error)?;
                match row.ok_or(CoreError::NotFound)? {
                    (Some(project), true) => Ok(project),
                    _ => Err(CoreError::InvalidInput),
                }
            }
        }
    }
}

fn pick(hill: ProjectHill, wanted: &Target) -> Result<HillTarget> {
    let kind = match wanted {
        Target::Phase(_) => HillTargetKind::Phase,
        Target::Task(_) => HillTargetKind::Task,
    };
    hill.targets
        .into_iter()
        .find(|target| target.kind == kind && target.id == wanted.id())
        .ok_or(CoreError::NotFound)
}

impl Db {
    /// The project's hill for whoever may read its timeline.
    pub async fn project_hill(&self, user_id: &str, project_id: Uuid) -> Result<ProjectHill> {
        let mut transaction = self.begin().await?;
        let reader = reader(&mut transaction, user_id, project_id).await?;
        let result = hill(
            &mut transaction,
            reader.workspace_id,
            project_id,
            &Mover::Person(&reader),
        )
        .await?;
        transaction.commit().await.map_err(database_error)?;
        Ok(result)
    }

    /// One phase or parent task with its history.
    pub async fn hill_target(
        &self,
        user_id: &str,
        phase_id: Option<Uuid>,
        task_id: Option<Uuid>,
    ) -> Result<HillTarget> {
        let wanted = Target::parse(phase_id, task_id)?;
        let mut transaction = self.begin().await?;
        let project_id = wanted.project(&mut transaction).await?;
        let reader = reader(&mut transaction, user_id, project_id).await?;
        let result = hill(
            &mut transaction,
            reader.workspace_id,
            project_id,
            &Mover::Person(&reader),
        )
        .await?;
        transaction.commit().await.map_err(database_error)?;
        pick(result, &wanted)
    }

    /// The project's hill for an agent of its organization
    /// (`projects.hill.list`).
    pub async fn agent_project_hill(
        &self,
        agent: &ResolvedAgent,
        project_id: Uuid,
    ) -> Result<ProjectHill> {
        let mut transaction = self.read_snapshot().await?;
        let actor: Actor = require_current_agent_reader(&mut transaction, agent).await?;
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
            &Resource {
                workspace_id: Some(workspace_id.to_string()),
                ..Resource::default()
            },
        ) {
            return Err(CoreError::Forbidden);
        }
        let result = hill(&mut transaction, workspace_id, project_id, &Mover::Agent).await?;
        transaction.commit().await.map_err(database_error)?;
        Ok(result)
    }

    /// Append a point to a phase's or a parent task's history.
    pub async fn move_hill_point(&self, user_id: &str, input: HillMove) -> Result<HillTarget> {
        let wanted = Target::parse(input.phase_id, input.task_id)?;
        if !(0..=100).contains(&input.position) {
            return Err(CoreError::InvalidInput);
        }
        self.mutate(MutationActor::Person(user_id), async move |connection| {
            let project_id = wanted.project(connection).await?;
            let reader = reader(connection, user_id, project_id).await?;
            let current = pick(
                hill(
                    connection,
                    reader.workspace_id,
                    project_id,
                    &Mover::Person(&reader),
                )
                .await?,
                &wanted,
            )?;
            if !current.can_move {
                return Err(if reader.archived {
                    CoreError::Conflict
                } else {
                    CoreError::Forbidden
                }
                .into());
            }
            let (phase, task) = match wanted {
                Target::Phase(id) => (Some(id), None),
                Target::Task(id) => (None, Some(id)),
            };
            sqlx::query(
                "INSERT INTO hill_points
                     (workspace_id, project_phase_id, task_id, position, moved_by)
                 VALUES ($1, $2, $3, $4, $5)",
            )
            .bind(reader.workspace_id)
            .bind(phase)
            .bind(task)
            .bind(input.position)
            .bind(reader.member_id)
            .execute(&mut *connection)
            .await?;
            Ok(pick(
                hill(
                    connection,
                    reader.workspace_id,
                    project_id,
                    &Mover::Person(&reader),
                )
                .await?,
                &wanted,
            )?)
        })
        .await
    }
}
