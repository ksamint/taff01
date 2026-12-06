use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

/// Spec workspaces.md WS-TZ: the organization's time zone. Time tracking dates
/// entries in it, and later capacity and billing periods follow it.
#[derive(Debug, Deserialize, JsonSchema, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OrganizationSettings {
    pub workspace_id: Uuid,
    /// A canonical IANA time zone name, such as `Asia/Hong_Kong` or `UTC`.
    #[schemars(length(min = 1, max = 100))]
    pub time_zone: String,
}

/// An admin's change; the name is matched to the IANA list ignoring case.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OrganizationSettingsEdit {
    #[schemars(length(min = 1, max = 100))]
    pub time_zone: String,
}
