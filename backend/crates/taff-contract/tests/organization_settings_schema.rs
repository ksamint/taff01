use schemars::schema_for;
use serde_json::{Value, json};
use taff_contract::{OrganizationSettings, OrganizationSettingsEdit};

#[test]
fn generated_organization_settings_schemas_are_current() {
    let committed: Value = serde_json::from_str(include_str!(
        "../../../../packages/schemas/generated/organization-settings.json"
    ))
    .unwrap();
    assert_eq!(
        committed,
        json!({
            "settings": schema_for!(OrganizationSettings),
            "edit": schema_for!(OrganizationSettingsEdit),
        })
    );
}
