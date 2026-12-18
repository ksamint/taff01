//! Collections of projects (plan 0005 W2, spec work-structure.md WS-4). An
//! initiative or a portfolio groups projects of one organization, nested at
//! most three levels. It hides nothing and changes no project or task
//! authority (plan 0005 rule 2).
//!
//! `collection:read` is `workspace:read` for anyone but a guest: every project
//! of an organization is readable to its non-guest members and agents, so the
//! roll-ups count the linked projects that are not archived. `collection:manage`
//! is a human admin, or the collection's current lead while the lead is a
//! member who is not a guest. Only an admin creates, archives or changes the
//! lead. Every check reads the person's current role in the same transaction.
use crate::{
    Db, MutationActor, MutationError, agent_access::require_current_agent_reader,
    task_criteria::person, write::database_error,
};
use chrono::{DateTime, Utc};
use sqlx::PgConnection;
use taff_contract::{
    Collection, CollectionEdit, CollectionInput, CollectionKind, CollectionRollup,
};
use taff_domain::{Action, Actor, CoreError, ResolvedAgent, Resource, Result, Role, can};
use uuid::Uuid;

const MAX_COLLECTIONS: i64 = 200;
/// Projects linked to one collection directly.
const MAX_PROJECTS: i64 = 200;
/// A top collection is level one; its grandchildren are level three.
const MAX_LEVELS: i32 = 3;

#[derive(sqlx::FromRow)]
struct Row {
    id: Uuid,
    workspace_id: Uuid,
    kind: String,
    name: String,
    parent_id: Option<Uuid>,
    lead_member_id: Option<Uuid>,
    version: i32,
    archived_at: Option<DateTime<Utc>>,
    project_ids: Vec<Uuid>,
    updated_at: DateTime<Utc>,
    projects: i64,
    tasks: i64,
    done: i64,
    overdue: i64,
    on_track: i64,
    at_risk: i64,
    off_track: i64,
}

impl TryFrom<Row> for Collection {
    type Error = CoreError;

    fn try_from(row: Row) -> Result<Self> {
        let kind = CollectionKind::parse(&row.kind)
            .ok_or_else(|| CoreError::Other(anyhow::anyhow!("invalid collection kind")))?;
        Ok(Self {
            id: row.id,
            workspace_id: row.workspace_id,
            kind,
            name: row.name,
            parent_id: row.parent_id,
            lead_member_id: row.lead_member_id,
            version: row.version,
            archived_at: row.archived_at,
            project_ids: row.project_ids,
            rollup: CollectionRollup {
                projects: row.projects,
                tasks: row.tasks,
                done: row.done,
                overdue: row.overdue,
                on_track: row.on_track,
                at_risk: row.at_risk,
                off_track: row.off_track,
                unrated: row.projects - row.on_track - row.at_risk - row.off_track,
            },
            updated_at: row.updated_at,
        })
    }
}

/// Collections of one organization with their direct projects and their
/// roll-up over themselves and their active descendants, each project once.
/// `collection` narrows to one; `archived` includes archived collections.
async fn select(
    connection: &mut PgConnection,
    workspace_id: Uuid,
    collection: Option<Uuid>,
    archived: bool,
) -> Result<Vec<Collection>> {
    let rows: Vec<Row> = sqlx::query_as(
        "WITH RECURSIVE chosen AS (
             SELECT id FROM collections
             WHERE workspace_id = $1 AND ($2::uuid IS NULL OR id = $2)
               AND ($3 OR archived_at IS NULL)
             ORDER BY lower(name), id
             LIMIT $4
         ),
         tree (root, id) AS (
             SELECT id, id FROM chosen
             UNION
             SELECT tree.root, child.id
             FROM tree
             JOIN collections child ON child.workspace_id = $1 AND child.parent_id = tree.id
                                   AND child.archived_at IS NULL
         ),
         linked AS (
             SELECT DISTINCT tree.root, collection_projects.project_id
             FROM tree
             JOIN collection_projects ON collection_projects.workspace_id = $1
                                     AND collection_projects.collection_id = tree.id
             JOIN projects ON projects.workspace_id = $1
                          AND projects.id = collection_projects.project_id
                          AND projects.archived = false
         ),
         work AS (
             SELECT linked.root,
                    count(tasks.id) AS tasks,
                    count(tasks.id) FILTER (WHERE tasks.status = 'done') AS done,
                    count(tasks.id) FILTER (WHERE tasks.status <> 'done' AND tasks.due_at < now()) AS overdue
             FROM linked
             JOIN tasks ON tasks.workspace_id = $1 AND tasks.project_id = linked.project_id
                       AND tasks.archived_at IS NULL
             GROUP BY linked.root
         ),
         health AS (
             SELECT linked.root,
                    count(*) AS projects,
                    count(*) FILTER (WHERE latest.health = 'on_track') AS on_track,
                    count(*) FILTER (WHERE latest.health = 'at_risk') AS at_risk,
                    count(*) FILTER (WHERE latest.health = 'off_track') AS off_track
             FROM linked
             LEFT JOIN LATERAL (
                 SELECT project_updates.health::text AS health FROM project_updates
                 WHERE project_updates.workspace_id = $1 AND project_updates.project_id = linked.project_id
                 ORDER BY project_updates.created_at DESC, project_updates.id DESC
                 LIMIT 1
             ) latest ON true
             GROUP BY linked.root
         )
         SELECT collections.id, collections.workspace_id, collections.kind, collections.name,
                collections.parent_id, collections.lead_member_id, collections.version,
                collections.archived_at, collections.updated_at,
                coalesce((SELECT array_agg(collection_projects.project_id
                                           ORDER BY collection_projects.created_at,
                                                    collection_projects.project_id)
                          FROM collection_projects
                          JOIN projects ON projects.workspace_id = $1
                                       AND projects.id = collection_projects.project_id
                                       AND projects.archived = false
                          WHERE collection_projects.collection_id = collections.id), '{}') AS project_ids,
                coalesce(health.projects, 0) AS projects,
                coalesce(work.tasks, 0) AS tasks,
                coalesce(work.done, 0) AS done,
                coalesce(work.overdue, 0) AS overdue,
                coalesce(health.on_track, 0) AS on_track,
                coalesce(health.at_risk, 0) AS at_risk,
                coalesce(health.off_track, 0) AS off_track
         FROM chosen
         JOIN collections ON collections.id = chosen.id
         LEFT JOIN work ON work.root = collections.id
         LEFT JOIN health ON health.root = collections.id
         ORDER BY lower(collections.name), collections.id",
    )
    .bind(workspace_id)
    .bind(collection)
    .bind(archived)
    .bind(MAX_COLLECTIONS)
    .fetch_all(connection)
    .await
    .map_err(database_error)?;
    rows.into_iter().map(Collection::try_from).collect()
}

async fn one(connection: &mut PgConnection, workspace_id: Uuid, id: Uuid) -> Result<Collection> {
    select(connection, workspace_id, Some(id), true)
        .await?
        .pop()
        .ok_or(CoreError::NotFound)
}

fn workspace(workspace_id: Uuid) -> Resource {
    Resource {
        workspace_id: Some(workspace_id.to_string()),
        ..Resource::default()
    }
}

/// `collection:read`: a member, admin or agent that may read the organization; never a guest.
pub(crate) fn reads(actor: &Actor, workspace_id: Uuid) -> bool {
    actor.role != Role::Guest && can(Some(actor), Action::WorkspaceRead, &workspace(workspace_id))
}

/// A human admin of the organization.
pub(crate) fn admin(actor: &Actor, workspace_id: Uuid) -> bool {
    can(
        Some(actor),
        Action::WorkspaceManage,
        &workspace(workspace_id),
    )
}

/// `collection:manage` on one collection: an admin, or its current lead.
fn manages(actor: &Actor, member: Uuid, workspace_id: Uuid, lead: Option<Uuid>) -> bool {
    admin(actor, workspace_id) || (reads(actor, workspace_id) && lead == Some(member))
}

/// The name without surrounding white space, as JavaScript `trim()` leaves it.
fn validate_name(name: &str) -> Result<String> {
    let name =
        name.trim_matches(|c: char| c == '\u{feff}' || (c.is_whitespace() && c != '\u{0085}'));
    if name.is_empty() || name.chars().count() > 80 || name.contains('\0') {
        Err(CoreError::InvalidInput)
    } else {
        Ok(name.to_owned())
    }
}

/// Moves, restores and archives take this lock so that two of them cannot
/// together build a cycle or a fourth level.
async fn lock_tree(connection: &mut PgConnection, workspace_id: Uuid) -> Result<()> {
    sqlx::query(
        "SELECT pg_advisory_xact_lock(hashtextextended('taff:collections:' || $1::text, 0))",
    )
    .bind(workspace_id)
    .execute(connection)
    .await
    .map_err(database_error)?;
    Ok(())
}

#[derive(sqlx::FromRow)]
struct LockedRow {
    workspace_id: Uuid,
    parent_id: Option<Uuid>,
    lead_member_id: Option<Uuid>,
    archived: bool,
    version: i32,
}

struct Locked {
    workspace_id: Uuid,
    member: Uuid,
    actor: Actor,
    parent_id: Option<Uuid>,
    lead_member_id: Option<Uuid>,
    archived: bool,
    version: i32,
}

/// The collection row, locked for a write, and the person writing, who must manage it.
async fn managed(connection: &mut PgConnection, user_id: &str, id: Uuid) -> Result<Locked> {
    let row: Option<LockedRow> = sqlx::query_as(
        "SELECT workspace_id, parent_id, lead_member_id, archived_at IS NOT NULL AS archived, version
         FROM collections WHERE id = $1 FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut *connection)
    .await
    .map_err(database_error)?;
    let LockedRow {
        workspace_id,
        parent_id,
        lead_member_id,
        archived,
        version,
    } = row.ok_or(CoreError::NotFound)?;
    let (member, actor) = person(connection, user_id, workspace_id).await?;
    if !reads(&actor, workspace_id) {
        return Err(CoreError::NotFound);
    }
    if !manages(&actor, member, workspace_id, lead_member_id) {
        return Err(CoreError::Forbidden);
    }
    Ok(Locked {
        workspace_id,
        member,
        actor,
        parent_id,
        lead_member_id,
        archived,
        version,
    })
}

/// A lead is a person of the organization who is not a guest.
pub(crate) async fn require_lead(
    connection: &mut PgConnection,
    workspace_id: Uuid,
    member: Uuid,
) -> Result<()> {
    let row: Option<(String, String)> = sqlx::query_as(
        "SELECT kind::text, role::text FROM members WHERE workspace_id = $1 AND id = $2 FOR SHARE",
    )
    .bind(workspace_id)
    .bind(member)
    .fetch_optional(connection)
    .await
    .map_err(database_error)?;
    match row {
        Some((kind, role)) if kind == "person" && role != "guest" => Ok(()),
        _ => Err(CoreError::InvalidInput),
    }
}

/// The level of an active parent (a top collection is one) and its lead. A
/// parent that is archived or in another organization is invalid input.
async fn parent_level(
    connection: &mut PgConnection,
    workspace_id: Uuid,
    parent: Uuid,
) -> Result<(i32, Option<Uuid>)> {
    let row: Option<(i32, Option<Uuid>, bool)> = sqlx::query_as(
        "WITH RECURSIVE up (id, parent_id, level) AS (
             SELECT id, parent_id, 1 FROM collections WHERE workspace_id = $1 AND id = $2
             UNION ALL
             SELECT collections.id, collections.parent_id, up.level + 1
             FROM up JOIN collections ON collections.workspace_id = $1 AND collections.id = up.parent_id
             WHERE up.level <= 4
         )
         SELECT (SELECT max(level) FROM up),
                collections.lead_member_id, collections.archived_at IS NOT NULL
         FROM collections WHERE workspace_id = $1 AND id = $2",
    )
    .bind(workspace_id)
    .bind(parent)
    .fetch_optional(connection)
    .await
    .map_err(database_error)?;
    match row {
        Some((level, lead, false)) => Ok((level, lead)),
        _ => Err(CoreError::InvalidInput),
    }
}

/// Levels from this collection down to its deepest descendant, archived ones
/// included (a restore must still fit), and whether `candidate` is among them.
async fn subtree(
    connection: &mut PgConnection,
    workspace_id: Uuid,
    id: Uuid,
    candidate: Uuid,
) -> Result<(i32, bool)> {
    sqlx::query_as(
        "WITH RECURSIVE down (id, level) AS (
             SELECT id, 1 FROM collections WHERE workspace_id = $1 AND id = $2
             UNION ALL
             SELECT collections.id, down.level + 1
             FROM down JOIN collections ON collections.workspace_id = $1 AND collections.parent_id = down.id
             WHERE down.level <= 4
         )
         SELECT max(level), bool_or(id = $3) FROM down",
    )
    .bind(workspace_id)
    .bind(id)
    .bind(candidate)
    .fetch_one(connection)
    .await
    .map_err(database_error)
}

async fn touch(connection: &mut PgConnection, id: Uuid) -> std::result::Result<(), MutationError> {
    sqlx::query("UPDATE collections SET version = version + 1, updated_at = now() WHERE id = $1")
        .bind(id)
        .execute(connection)
        .await?;
    Ok(())
}

/// Links go to active collections only.
fn require_active(locked: &Locked) -> Result<()> {
    if locked.archived {
        Err(CoreError::Conflict)
    } else {
        Ok(())
    }
}

impl Db {
    /// The organization's active collections, for anyone but a guest.
    pub async fn collections(&self, user_id: &str, workspace_id: Uuid) -> Result<Vec<Collection>> {
        let mut transaction = self.begin().await?;
        let (_, actor) = person(&mut transaction, user_id, workspace_id).await?;
        if !reads(&actor, workspace_id) {
            return Err(CoreError::Forbidden);
        }
        let rows = select(&mut transaction, workspace_id, None, false).await?;
        transaction.commit().await.map_err(database_error)?;
        Ok(rows)
    }

    /// One collection, archived or not. Outside its organization it does not exist.
    pub async fn collection(&self, user_id: &str, id: Uuid) -> Result<Collection> {
        let mut transaction = self.begin().await?;
        let workspace_id: Uuid =
            sqlx::query_scalar("SELECT workspace_id FROM collections WHERE id = $1")
                .bind(id)
                .fetch_optional(&mut *transaction)
                .await
                .map_err(database_error)?
                .ok_or(CoreError::NotFound)?;
        let (_, actor) = person(&mut transaction, user_id, workspace_id).await?;
        if !reads(&actor, workspace_id) {
            return Err(CoreError::NotFound);
        }
        let collection = one(&mut transaction, workspace_id, id).await?;
        transaction.commit().await.map_err(database_error)?;
        Ok(collection)
    }

    /// The calling agent's organization's active collections (the `collections.list` read tool).
    pub async fn agent_collections(&self, agent: &ResolvedAgent) -> Result<Vec<Collection>> {
        let mut transaction = self.read_snapshot().await?;
        let actor = require_current_agent_reader(&mut transaction, agent).await?;
        let workspace_id =
            Uuid::parse_str(&actor.workspace_id).map_err(|_| CoreError::Forbidden)?;
        if !reads(&actor, workspace_id) {
            return Err(CoreError::Forbidden);
        }
        let rows = select(&mut transaction, workspace_id, None, false).await?;
        transaction.commit().await.map_err(database_error)?;
        Ok(rows)
    }

    /// An admin creates a collection, at the top or under an active one, within three levels.
    pub async fn create_collection(
        &self,
        user_id: &str,
        input: CollectionInput,
    ) -> Result<Collection> {
        let name = validate_name(&input.name)?;
        self.mutate(MutationActor::Person(user_id), async move |connection| {
            let workspace_id = input.workspace_id;
            let (_, actor) = person(connection, user_id, workspace_id).await?;
            if !admin(&actor, workspace_id) {
                return Err(CoreError::Forbidden.into());
            }
            if let Some(lead) = input.lead_member_id {
                require_lead(connection, workspace_id, lead).await?;
            }
            if let Some(parent) = input.parent_id {
                lock_tree(connection, workspace_id).await?;
                let (level, _) = parent_level(connection, workspace_id, parent).await?;
                if level + 1 > MAX_LEVELS {
                    return Err(CoreError::InvalidInput.into());
                }
            }
            let id: Uuid = sqlx::query_scalar(
                "INSERT INTO collections (workspace_id, kind, name, parent_id, lead_member_id)
                 VALUES ($1, $2, $3, $4, $5) RETURNING id",
            )
            .bind(workspace_id)
            .bind(input.kind.as_str())
            .bind(&name)
            .bind(input.parent_id)
            .bind(input.lead_member_id)
            .fetch_one(&mut *connection)
            .await?;
            Ok(one(connection, workspace_id, id).await?)
        })
        .await
    }

    /// Rename, change the kind or the parent; an admin also changes the lead,
    /// archives or restores. A move needs the right to manage the new parent.
    pub async fn edit_collection(
        &self,
        user_id: &str,
        id: Uuid,
        input: CollectionEdit,
    ) -> Result<Collection> {
        let name = validate_name(&input.name)?;
        self.mutate(MutationActor::Person(user_id), async move |connection| {
            let locked = managed(connection, user_id, id).await?;
            let workspace_id = locked.workspace_id;
            if locked.version != input.version {
                return Err(CoreError::Conflict.into());
            }
            let is_admin = admin(&locked.actor, workspace_id);
            if !is_admin
                && (input.lead_member_id != locked.lead_member_id
                    || input.archived != locked.archived)
            {
                return Err(CoreError::Forbidden.into());
            }
            if let Some(lead) = input.lead_member_id
                && input.lead_member_id != locked.lead_member_id
            {
                require_lead(connection, workspace_id, lead).await?;
            }
            let moved = input.parent_id != locked.parent_id;
            let restored = locked.archived && !input.archived;
            let archiving = !locked.archived && input.archived;
            if moved || restored || archiving {
                lock_tree(connection, workspace_id).await?;
            }
            if archiving {
                let children: bool = sqlx::query_scalar(
                    "SELECT EXISTS (SELECT 1 FROM collections
                                    WHERE workspace_id = $1 AND parent_id = $2 AND archived_at IS NULL)",
                )
                .bind(workspace_id)
                .bind(id)
                .fetch_one(&mut *connection)
                .await?;
                if children {
                    return Err(CoreError::Conflict.into());
                }
            }
            if let Some(parent) = input.parent_id
                && (moved || restored)
            {
                let (levels, inside) = subtree(connection, workspace_id, id, parent).await?;
                if inside {
                    return Err(CoreError::InvalidInput.into());
                }
                let (level, parent_lead) = parent_level(connection, workspace_id, parent).await?;
                if level + levels > MAX_LEVELS {
                    return Err(CoreError::InvalidInput.into());
                }
                if moved && !is_admin && parent_lead != Some(locked.member) {
                    return Err(CoreError::Forbidden.into());
                }
            }
            sqlx::query(
                "UPDATE collections SET kind = $2, name = $3, parent_id = $4, lead_member_id = $5,
                        archived_at = CASE WHEN NOT $6 THEN NULL ELSE coalesce(archived_at, now()) END,
                        version = version + 1, updated_at = now()
                 WHERE id = $1",
            )
            .bind(id)
            .bind(input.kind.as_str())
            .bind(&name)
            .bind(input.parent_id)
            .bind(input.lead_member_id)
            .bind(input.archived)
            .execute(&mut *connection)
            .await?;
            Ok(one(connection, workspace_id, id).await?)
        })
        .await
    }

    /// Link a project of the organization that is not archived; linking twice changes nothing.
    pub async fn add_collection_project(
        &self,
        user_id: &str,
        id: Uuid,
        project: Uuid,
    ) -> Result<Collection> {
        self.mutate(MutationActor::Person(user_id), async move |connection| {
            let locked = managed(connection, user_id, id).await?;
            require_active(&locked)?;
            let workspace_id = locked.workspace_id;
            let found: bool = sqlx::query_scalar(
                "SELECT EXISTS (SELECT 1 FROM projects
                                WHERE workspace_id = $1 AND id = $2 AND archived = false)",
            )
            .bind(workspace_id)
            .bind(project)
            .fetch_one(&mut *connection)
            .await?;
            if !found {
                return Err(CoreError::InvalidInput.into());
            }
            let count: i64 = sqlx::query_scalar(
                "SELECT count(*) FROM collection_projects WHERE collection_id = $1",
            )
            .bind(id)
            .fetch_one(&mut *connection)
            .await?;
            let added = sqlx::query(
                "INSERT INTO collection_projects (workspace_id, collection_id, project_id)
                 SELECT $1, $2, $3 WHERE $4
                 ON CONFLICT (collection_id, project_id) DO NOTHING",
            )
            .bind(workspace_id)
            .bind(id)
            .bind(project)
            .bind(count < MAX_PROJECTS)
            .execute(&mut *connection)
            .await?
            .rows_affected();
            if added > 0 {
                touch(connection, id).await?;
            } else {
                let linked: bool = sqlx::query_scalar(
                    "SELECT EXISTS (SELECT 1 FROM collection_projects
                                    WHERE collection_id = $1 AND project_id = $2)",
                )
                .bind(id)
                .bind(project)
                .fetch_one(&mut *connection)
                .await?;
                if !linked {
                    return Err(CoreError::Conflict.into());
                }
            }
            Ok(one(connection, workspace_id, id).await?)
        })
        .await
    }

    /// Unlink a project; a project that is not linked is left as it is.
    pub async fn remove_collection_project(
        &self,
        user_id: &str,
        id: Uuid,
        project: Uuid,
    ) -> Result<Collection> {
        self.mutate(MutationActor::Person(user_id), async move |connection| {
            let locked = managed(connection, user_id, id).await?;
            let removed = sqlx::query(
                "DELETE FROM collection_projects WHERE collection_id = $1 AND project_id = $2",
            )
            .bind(id)
            .bind(project)
            .execute(&mut *connection)
            .await?
            .rows_affected();
            if removed > 0 {
                touch(connection, id).await?;
            }
            Ok(one(connection, locked.workspace_id, id).await?)
        })
        .await
    }
}
