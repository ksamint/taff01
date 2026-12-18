//! Custom fields (plan 0005 W6, spec work-structure.md WS-8). An admin
//! defines typed fields for tasks or for projects; a person who may edit a
//! task (`task:edit`) or manage a project (`project:manage`) sets its values.
//!
//! `field:read` is `collection:read` for people: anyone in the organization
//! but a guest. An agent reads a task's fields when it may edit the task, as
//! for acceptance criteria, and a project's fields when it may read the
//! organization. Archived definitions stay readable on the values that use
//! them; an archived choice stays on its values and cannot be newly chosen.
use crate::{
    Db, MutationActor, MutationError,
    agent_access::require_current_agent_reader,
    collections::{admin, reads},
    project_health::{require_agent_project, require_project},
    task_criteria::{person, read_task},
    write::database_error,
};
use chrono::{DateTime, NaiveDate, Utc};
use serde_json::Value;
use sqlx::{PgConnection, types::Json};
use std::collections::HashSet;
use taff_contract::{
    FieldChoice, FieldChoiceInput, FieldDefinition, FieldDefinitionEdit, FieldDefinitionInput,
    FieldTarget, FieldType, FieldValue, TargetFields,
};
use taff_domain::{Action, CoreError, ResolvedAgent, Resource, Result, can};
use uuid::Uuid;

const MAX_DEFINITIONS: i64 = 200;
const MAX_CHOICES: usize = 50;
const MAX_TEXT: usize = 500;
const MAX_NUMBER: f64 = 1e12;

#[derive(sqlx::FromRow)]
struct DefinitionRow {
    id: Uuid,
    workspace_id: Uuid,
    target_kind: String,
    name: String,
    value_type: String,
    choices: Json<Vec<FieldChoice>>,
    version: i32,
    archived_at: Option<DateTime<Utc>>,
    updated_at: DateTime<Utc>,
}

impl TryFrom<DefinitionRow> for FieldDefinition {
    type Error = CoreError;

    fn try_from(row: DefinitionRow) -> Result<Self> {
        let invalid = || CoreError::Other(anyhow::anyhow!("invalid field definition"));
        Ok(Self {
            id: row.id,
            workspace_id: row.workspace_id,
            target: FieldTarget::parse(&row.target_kind).ok_or_else(invalid)?,
            name: row.name,
            value_type: FieldType::parse(&row.value_type).ok_or_else(invalid)?,
            choices: row.choices.0,
            version: row.version,
            archived_at: row.archived_at,
            updated_at: row.updated_at,
        })
    }
}

#[derive(sqlx::FromRow)]
struct ValueRow {
    definition_id: Uuid,
    target_id: Uuid,
    value: Value,
    version: i32,
    updated_at: DateTime<Utc>,
}

impl From<ValueRow> for FieldValue {
    fn from(row: ValueRow) -> Self {
        Self {
            definition_id: row.definition_id,
            target_id: row.target_id,
            value: row.value,
            version: row.version,
            updated_at: row.updated_at,
        }
    }
}

const DEFINITION_COLUMNS: &str = "id, workspace_id, target_kind, name, value_type, choices, \
                                  version, archived_at, updated_at";

/// Definitions of one organization, active first, then by target and name.
async fn definitions(
    connection: &mut PgConnection,
    workspace_id: Uuid,
    id: Option<Uuid>,
) -> Result<Vec<FieldDefinition>> {
    let rows: Vec<DefinitionRow> = sqlx::query_as(&format!(
        "SELECT {DEFINITION_COLUMNS} FROM field_definitions
         WHERE workspace_id = $1 AND ($2::uuid IS NULL OR id = $2)
         ORDER BY archived_at IS NOT NULL, target_kind DESC, lower(name), id
         LIMIT $3"
    ))
    .bind(workspace_id)
    .bind(id)
    .bind(MAX_DEFINITIONS)
    .fetch_all(connection)
    .await
    .map_err(database_error)?;
    rows.into_iter().map(FieldDefinition::try_from).collect()
}

async fn one(
    connection: &mut PgConnection,
    workspace_id: Uuid,
    id: Uuid,
) -> Result<FieldDefinition> {
    definitions(connection, workspace_id, Some(id))
        .await?
        .pop()
        .ok_or(CoreError::NotFound)
}

/// The fields of one task or project: active definitions for its kind,
/// archived ones that still hold a value on it, and its values.
async fn target_fields(
    connection: &mut PgConnection,
    workspace_id: Uuid,
    target: FieldTarget,
    target_id: Uuid,
) -> Result<TargetFields> {
    let column = match target {
        FieldTarget::Task => "task_id",
        FieldTarget::Project => "project_id",
    };
    let rows: Vec<DefinitionRow> = sqlx::query_as(&format!(
        "SELECT {DEFINITION_COLUMNS} FROM field_definitions
         WHERE workspace_id = $1 AND target_kind = $2
           AND (archived_at IS NULL OR EXISTS (
                SELECT 1 FROM field_values
                WHERE field_values.definition_id = field_definitions.id
                  AND field_values.{column} = $3))
         ORDER BY archived_at IS NOT NULL, lower(name), id
         LIMIT $4"
    ))
    .bind(workspace_id)
    .bind(target.as_str())
    .bind(target_id)
    .bind(MAX_DEFINITIONS)
    .fetch_all(&mut *connection)
    .await
    .map_err(database_error)?;
    let definitions = rows
        .into_iter()
        .map(FieldDefinition::try_from)
        .collect::<Result<Vec<_>>>()?;
    let values: Vec<ValueRow> = sqlx::query_as(&format!(
        "SELECT field_values.definition_id, field_values.{column} AS target_id, field_values.value,
                field_values.version, field_values.updated_at
         FROM field_values
         JOIN field_definitions ON field_definitions.id = field_values.definition_id
         WHERE field_values.workspace_id = $1 AND field_values.{column} = $2
         ORDER BY lower(field_definitions.name), field_definitions.id
         LIMIT $3"
    ))
    .bind(workspace_id)
    .bind(target_id)
    .bind(MAX_DEFINITIONS)
    .fetch_all(connection)
    .await
    .map_err(database_error)?;
    Ok(TargetFields {
        definitions,
        values: values.into_iter().map(FieldValue::from).collect(),
    })
}

/// Trimmed as JavaScript `trim()` trims, then 1..=`max` characters.
fn text(value: &str, max: usize) -> Result<String> {
    let value =
        value.trim_matches(|c: char| c == '\u{feff}' || (c.is_whitespace() && c != '\u{0085}'));
    if value.is_empty() || value.chars().count() > max || value.contains('\0') {
        Err(CoreError::InvalidInput)
    } else {
        Ok(value.to_owned())
    }
}

/// The choices after an edit: every existing choice once, in the sent order,
/// new ones with a fresh id, labels unique regardless of case. Only a choice
/// field has choices, and it keeps at least one that is not archived.
fn choices(
    value_type: FieldType,
    existing: &[FieldChoice],
    input: Vec<FieldChoiceInput>,
) -> Result<Vec<FieldChoice>> {
    if value_type != FieldType::Choice {
        return if input.is_empty() {
            Ok(Vec::new())
        } else {
            Err(CoreError::InvalidInput)
        };
    }
    if input.len() > MAX_CHOICES {
        return Err(CoreError::InvalidInput);
    }
    let known: HashSet<Uuid> = existing.iter().map(|choice| choice.id).collect();
    let mut seen = HashSet::new();
    let mut labels = HashSet::new();
    let mut out = Vec::with_capacity(input.len());
    for choice in input {
        let label = text(&choice.label, 40)?;
        if !labels.insert(label.to_lowercase()) {
            return Err(CoreError::InvalidInput);
        }
        let id = match choice.id {
            Some(id) if known.contains(&id) && seen.insert(id) => id,
            Some(_) => return Err(CoreError::InvalidInput),
            None => Uuid::new_v4(),
        };
        out.push(FieldChoice {
            id,
            label,
            archived: choice.archived,
        });
    }
    if seen.len() != known.len() || !out.iter().any(|choice| !choice.archived) {
        return Err(CoreError::InvalidInput);
    }
    Ok(out)
}

/// Definitions are created, renamed and restored under this lock so that two
/// active fields of one kind never share a name.
async fn lock_names(
    connection: &mut PgConnection,
    workspace_id: Uuid,
    target: FieldTarget,
    name: &str,
    except: Option<Uuid>,
) -> std::result::Result<(), MutationError> {
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended('taff:fields:' || $1::text, 0))")
        .bind(workspace_id)
        .execute(&mut *connection)
        .await?;
    let taken: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM field_definitions
                        WHERE workspace_id = $1 AND target_kind = $2 AND archived_at IS NULL
                          AND lower(name) = lower($3) AND id IS DISTINCT FROM $4)",
    )
    .bind(workspace_id)
    .bind(target.as_str())
    .bind(name)
    .bind(except)
    .fetch_one(connection)
    .await?;
    if taken {
        Err(CoreError::Conflict.into())
    } else {
        Ok(())
    }
}

/// The stored form of a value, checked against its definition.
async fn checked_value(
    connection: &mut PgConnection,
    definition: &FieldDefinition,
    value: Value,
) -> Result<Value> {
    let invalid = || CoreError::InvalidInput;
    Ok(match definition.value_type {
        FieldType::Text => Value::String(text(value.as_str().ok_or_else(invalid)?, MAX_TEXT)?),
        FieldType::Number => {
            let number = value.as_f64().ok_or_else(invalid)?;
            if !number.is_finite() || number.abs() > MAX_NUMBER {
                return Err(invalid());
            }
            value
        }
        FieldType::Date => {
            let date = value.as_str().ok_or_else(invalid)?;
            NaiveDate::parse_from_str(date, "%Y-%m-%d").map_err(|_| invalid())?;
            if date.len() != 10 {
                return Err(invalid());
            }
            value
        }
        FieldType::Boolean => Value::Bool(value.as_bool().ok_or_else(invalid)?),
        FieldType::Choice => {
            let id = Uuid::parse_str(value.as_str().ok_or_else(invalid)?).map_err(|_| invalid())?;
            if !definition
                .choices
                .iter()
                .any(|choice| choice.id == id && !choice.archived)
            {
                return Err(invalid());
            }
            Value::String(id.to_string())
        }
        FieldType::Person => {
            let id = Uuid::parse_str(value.as_str().ok_or_else(invalid)?).map_err(|_| invalid())?;
            let found: bool = sqlx::query_scalar(
                "SELECT EXISTS (SELECT 1 FROM members
                                WHERE workspace_id = $1 AND id = $2 AND kind = 'person')",
            )
            .bind(definition.workspace_id)
            .bind(id)
            .fetch_one(connection)
            .await
            .map_err(database_error)?;
            if !found {
                return Err(invalid());
            }
            Value::String(id.to_string())
        }
    })
}

/// The definition, locked against an archive while a value is written.
async fn writable_definition(connection: &mut PgConnection, id: Uuid) -> Result<FieldDefinition> {
    let row: Option<DefinitionRow> = sqlx::query_as(&format!(
        "SELECT {DEFINITION_COLUMNS} FROM field_definitions WHERE id = $1 FOR SHARE"
    ))
    .bind(id)
    .fetch_optional(connection)
    .await
    .map_err(database_error)?;
    FieldDefinition::try_from(row.ok_or(CoreError::NotFound)?)
}

/// The person may edit the target of a value: `task:edit` on a task that is
/// not archived, `project:manage` on a project that is not archived. Outside
/// the definition's organization, or for a guest, the target does not exist.
async fn require_target_editor(
    connection: &mut PgConnection,
    user_id: &str,
    definition: &FieldDefinition,
    target_id: Uuid,
) -> Result<()> {
    let workspace_id = definition.workspace_id;
    match definition.target {
        FieldTarget::Task => {
            let task: Option<(Uuid, Uuid, Option<Uuid>)> = sqlx::query_as(
                "SELECT workspace_id, owner_id, worker_id FROM tasks
                 WHERE id = $1 AND archived_at IS NULL FOR SHARE",
            )
            .bind(target_id)
            .fetch_optional(&mut *connection)
            .await
            .map_err(database_error)?;
            let (task_workspace, owner, worker) = task.ok_or(CoreError::NotFound)?;
            if task_workspace != workspace_id {
                return Err(CoreError::NotFound);
            }
            let (_, actor) = person(connection, user_id, workspace_id).await?;
            if !reads(&actor, workspace_id) {
                return Err(CoreError::NotFound);
            }
            let resource = Resource {
                workspace_id: Some(workspace_id.to_string()),
                task_id: Some(target_id.to_string()),
                owner_id: Some(owner.to_string()),
                worker_id: worker.map(|id| id.to_string()),
                ..Resource::default()
            };
            if can(Some(&actor), Action::TaskEdit, &resource) {
                Ok(())
            } else {
                Err(CoreError::Forbidden)
            }
        }
        FieldTarget::Project => {
            let project: Option<(Uuid, bool)> = sqlx::query_as(
                "SELECT workspace_id, archived FROM projects WHERE id = $1 FOR SHARE",
            )
            .bind(target_id)
            .fetch_optional(&mut *connection)
            .await
            .map_err(database_error)?;
            let (project_workspace, archived) = project.ok_or(CoreError::NotFound)?;
            if project_workspace != workspace_id || archived {
                return Err(CoreError::NotFound);
            }
            let (_, actor) = person(connection, user_id, workspace_id).await?;
            if !reads(&actor, workspace_id) {
                return Err(CoreError::NotFound);
            }
            require_project(connection, user_id, target_id, Action::ProjectManage).await?;
            Ok(())
        }
    }
}

impl Db {
    /// The organization's field definitions, archived ones last, for anyone but a guest.
    pub async fn fields(&self, user_id: &str, workspace_id: Uuid) -> Result<Vec<FieldDefinition>> {
        let mut transaction = self.begin().await?;
        let (_, actor) = person(&mut transaction, user_id, workspace_id).await?;
        if !reads(&actor, workspace_id) {
            return Err(CoreError::Forbidden);
        }
        let rows = definitions(&mut transaction, workspace_id, None).await?;
        transaction.commit().await.map_err(database_error)?;
        Ok(rows)
    }

    /// One definition. Outside its organization, or for a guest, it does not exist.
    pub async fn field(&self, user_id: &str, id: Uuid) -> Result<FieldDefinition> {
        let mut transaction = self.begin().await?;
        let workspace_id: Uuid =
            sqlx::query_scalar("SELECT workspace_id FROM field_definitions WHERE id = $1")
                .bind(id)
                .fetch_optional(&mut *transaction)
                .await
                .map_err(database_error)?
                .ok_or(CoreError::NotFound)?;
        let (_, actor) = person(&mut transaction, user_id, workspace_id).await?;
        if !reads(&actor, workspace_id) {
            return Err(CoreError::NotFound);
        }
        let definition = one(&mut transaction, workspace_id, id).await?;
        transaction.commit().await.map_err(database_error)?;
        Ok(definition)
    }

    /// The fields of one task or project that is not archived, for anyone in
    /// its organization but a guest.
    pub async fn target_fields(
        &self,
        user_id: &str,
        target: FieldTarget,
        target_id: Uuid,
    ) -> Result<TargetFields> {
        let mut transaction = self.begin().await?;
        let workspace_id: Uuid = match target {
            FieldTarget::Task => sqlx::query_scalar(
                "SELECT workspace_id FROM tasks WHERE id = $1 AND archived_at IS NULL",
            ),
            FieldTarget::Project => {
                sqlx::query_scalar("SELECT workspace_id FROM projects WHERE id = $1")
            }
        }
        .bind(target_id)
        .fetch_optional(&mut *transaction)
        .await
        .map_err(database_error)?
        .ok_or(CoreError::NotFound)?;
        let (_, actor) = person(&mut transaction, user_id, workspace_id).await?;
        if !reads(&actor, workspace_id) {
            return Err(CoreError::NotFound);
        }
        let fields = target_fields(&mut transaction, workspace_id, target, target_id).await?;
        transaction.commit().await.map_err(database_error)?;
        Ok(fields)
    }

    /// A task's fields for an agent that may edit the task (`tasks.fields.list`).
    pub async fn agent_task_fields(
        &self,
        agent: &ResolvedAgent,
        task_id: Uuid,
    ) -> Result<TargetFields> {
        let mut transaction = self.read_snapshot().await?;
        let actor = require_current_agent_reader(&mut transaction, agent).await?;
        let task = read_task(&mut transaction, task_id)
            .await?
            .ok_or(CoreError::NotFound)?;
        if !can(Some(&actor), Action::TaskEdit, &task.resource()) {
            return Err(CoreError::Forbidden);
        }
        let fields = target_fields(
            &mut transaction,
            task.workspace_id,
            FieldTarget::Task,
            task_id,
        )
        .await?;
        transaction.commit().await.map_err(database_error)?;
        Ok(fields)
    }

    /// A project's fields for an agent of its organization (`projects.fields.list`).
    pub async fn agent_project_fields(
        &self,
        agent: &ResolvedAgent,
        project_id: Uuid,
    ) -> Result<TargetFields> {
        let mut transaction = self.read_snapshot().await?;
        let actor = require_current_agent_reader(&mut transaction, agent).await?;
        let workspace_id = require_agent_project(&mut transaction, &actor, project_id).await?;
        let fields = target_fields(
            &mut transaction,
            workspace_id,
            FieldTarget::Project,
            project_id,
        )
        .await?;
        transaction.commit().await.map_err(database_error)?;
        Ok(fields)
    }

    /// A human admin defines a field for tasks or for projects.
    pub async fn create_field(
        &self,
        user_id: &str,
        input: FieldDefinitionInput,
    ) -> Result<FieldDefinition> {
        let name = text(&input.name, 60)?;
        let options = choices(input.value_type, &[], input.choices)?;
        if input.value_type == FieldType::Choice && options.is_empty() {
            return Err(CoreError::InvalidInput);
        }
        self.mutate(MutationActor::Person(user_id), async move |connection| {
            let workspace_id = input.workspace_id;
            let (_, actor) = person(connection, user_id, workspace_id).await?;
            if !admin(&actor, workspace_id) {
                return Err(CoreError::Forbidden.into());
            }
            lock_names(connection, workspace_id, input.target, &name, None).await?;
            let id: Uuid = sqlx::query_scalar(
                "INSERT INTO field_definitions (workspace_id, target_kind, name, value_type, choices)
                 VALUES ($1, $2, $3, $4, $5) RETURNING id",
            )
            .bind(workspace_id)
            .bind(input.target.as_str())
            .bind(&name)
            .bind(input.value_type.as_str())
            .bind(Json(&options))
            .fetch_one(&mut *connection)
            .await?;
            Ok(one(connection, workspace_id, id).await?)
        })
        .await
    }

    /// A human admin renames, edits the choices, archives or restores a field.
    /// Its target and its type never change.
    pub async fn edit_field(
        &self,
        user_id: &str,
        id: Uuid,
        input: FieldDefinitionEdit,
    ) -> Result<FieldDefinition> {
        let name = text(&input.name, 60)?;
        self.mutate(MutationActor::Person(user_id), async move |connection| {
            let row: Option<DefinitionRow> = sqlx::query_as(&format!(
                "SELECT {DEFINITION_COLUMNS} FROM field_definitions WHERE id = $1 FOR UPDATE"
            ))
            .bind(id)
            .fetch_optional(&mut *connection)
            .await?;
            let current = FieldDefinition::try_from(row.ok_or(CoreError::NotFound)?)?;
            let workspace_id = current.workspace_id;
            let (_, actor) = person(connection, user_id, workspace_id).await?;
            if !reads(&actor, workspace_id) {
                return Err(CoreError::NotFound.into());
            }
            if !admin(&actor, workspace_id) {
                return Err(CoreError::Forbidden.into());
            }
            if current.version != input.version {
                return Err(CoreError::Conflict.into());
            }
            let options = choices(current.value_type, &current.choices, input.choices)?;
            if !input.archived {
                lock_names(connection, workspace_id, current.target, &name, Some(id)).await?;
            }
            sqlx::query(
                "UPDATE field_definitions SET name = $2, choices = $3,
                        archived_at = CASE WHEN NOT $4 THEN NULL ELSE coalesce(archived_at, now()) END,
                        version = version + 1, updated_at = now()
                 WHERE id = $1",
            )
            .bind(id)
            .bind(&name)
            .bind(Json(&options))
            .bind(input.archived)
            .execute(&mut *connection)
            .await?;
            Ok(one(connection, workspace_id, id).await?)
        })
        .await
    }

    /// Set the value of an active field on a task or project the person may edit.
    pub async fn set_field_value(
        &self,
        user_id: &str,
        definition_id: Uuid,
        target_id: Uuid,
        value: Value,
    ) -> Result<FieldValue> {
        self.mutate(MutationActor::Person(user_id), async move |connection| {
            let definition = writable_definition(connection, definition_id).await?;
            require_target_editor(connection, user_id, &definition, target_id).await?;
            if definition.archived_at.is_some() {
                return Err(CoreError::Conflict.into());
            }
            let value = checked_value(connection, &definition, value).await?;
            let (column, task, project) = match definition.target {
                FieldTarget::Task => ("task_id", Some(target_id), None),
                FieldTarget::Project => ("project_id", None, Some(target_id)),
            };
            let row: ValueRow = sqlx::query_as(&format!(
                "INSERT INTO field_values (workspace_id, definition_id, task_id, project_id, value)
                 VALUES ($1, $2, $3, $4, $5)
                 ON CONFLICT (definition_id, {column}) WHERE {column} IS NOT NULL
                 DO UPDATE SET value = excluded.value, version = field_values.version + 1,
                               updated_at = now()
                 RETURNING definition_id, {column} AS target_id, value, version, updated_at"
            ))
            .bind(definition.workspace_id)
            .bind(definition_id)
            .bind(task)
            .bind(project)
            .bind(&value)
            .fetch_one(&mut *connection)
            .await?;
            Ok(FieldValue::from(row))
        })
        .await
    }

    /// Clear a value; clearing one that is not set changes nothing. An
    /// archived field's values may still be cleared.
    pub async fn clear_field_value(
        &self,
        user_id: &str,
        definition_id: Uuid,
        target_id: Uuid,
    ) -> Result<()> {
        self.mutate(MutationActor::Person(user_id), async move |connection| {
            let definition = writable_definition(connection, definition_id).await?;
            require_target_editor(connection, user_id, &definition, target_id).await?;
            sqlx::query(
                "DELETE FROM field_values
                 WHERE definition_id = $1 AND (task_id = $2 OR project_id = $2)",
            )
            .bind(definition_id)
            .bind(target_id)
            .execute(&mut *connection)
            .await?;
            Ok(())
        })
        .await
    }
}
