use chrono::{DateTime, Utc};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use uuid::Uuid;

/// Plan 0005 W6 (spec work-structure.md WS-8): what a field is set on.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum FieldTarget {
    Task,
    Project,
}

impl FieldTarget {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Task => "task",
            Self::Project => "project",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "task" => Some(Self::Task),
            "project" => Some(Self::Project),
            _ => None,
        }
    }
}

/// The kind of value a field holds. It cannot change after the field exists.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum FieldType {
    /// A string of 1 to 500 characters.
    Text,
    /// A finite number within ±10¹².
    Number,
    /// A calendar date, `YYYY-MM-DD`.
    Date,
    /// The id of one choice that is not archived.
    Choice,
    /// The id of a person of the organization.
    Person,
    /// `true` or `false`.
    Boolean,
}

impl FieldType {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Text => "text",
            Self::Number => "number",
            Self::Date => "date",
            Self::Choice => "choice",
            Self::Person => "person",
            Self::Boolean => "boolean",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "text" => Some(Self::Text),
            "number" => Some(Self::Number),
            "date" => Some(Self::Date),
            "choice" => Some(Self::Choice),
            "person" => Some(Self::Person),
            "boolean" => Some(Self::Boolean),
            _ => None,
        }
    }
}

/// One option of a choice field. An archived choice stays on the values that
/// use it and cannot be newly chosen.
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FieldChoice {
    pub id: Uuid,
    #[schemars(length(min = 1, max = 40))]
    pub label: String,
    pub archived: bool,
}

/// A choice as an admin sends it: a new one has no id.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FieldChoiceInput {
    #[serde(default)]
    pub id: Option<Uuid>,
    #[schemars(length(min = 1, max = 40))]
    pub label: String,
    #[serde(default)]
    pub archived: bool,
}

#[derive(Debug, Deserialize, JsonSchema, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FieldDefinition {
    pub id: Uuid,
    pub workspace_id: Uuid,
    pub target: FieldTarget,
    #[schemars(length(min = 1, max = 60))]
    pub name: String,
    pub value_type: FieldType,
    /// Options of a choice field, in order; empty for other types.
    #[schemars(length(max = 50))]
    pub choices: Vec<FieldChoice>,
    #[schemars(range(min = 1))]
    pub version: i32,
    pub archived_at: Option<DateTime<Utc>>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FieldDefinitionInput {
    pub workspace_id: Uuid,
    pub target: FieldTarget,
    #[schemars(length(min = 1, max = 60))]
    pub name: String,
    pub value_type: FieldType,
    #[serde(default)]
    #[schemars(length(max = 50))]
    pub choices: Vec<FieldChoiceInput>,
}

/// A whole replacement of the editable parts, checked against `version`.
/// Every existing choice must be sent again; archive one instead of dropping it.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FieldDefinitionEdit {
    #[schemars(range(min = 1))]
    pub version: i32,
    #[schemars(length(min = 1, max = 60))]
    pub name: String,
    #[schemars(length(max = 50))]
    pub choices: Vec<FieldChoiceInput>,
    pub archived: bool,
}

/// The value of one field on one task or project.
#[derive(Debug, Deserialize, JsonSchema, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FieldValue {
    pub definition_id: Uuid,
    /// The task or the project, as the definition's target says.
    pub target_id: Uuid,
    pub value: Value,
    #[schemars(range(min = 1))]
    pub version: i32,
    pub updated_at: DateTime<Utc>,
}

/// The fields of one task or project: the active definitions for its kind,
/// archived ones that still hold a value here, and the values.
#[derive(Debug, Deserialize, JsonSchema, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TargetFields {
    #[schemars(length(max = 200))]
    pub definitions: Vec<FieldDefinition>,
    #[schemars(length(max = 200))]
    pub values: Vec<FieldValue>,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FieldValueInput {
    pub value: Value,
}
