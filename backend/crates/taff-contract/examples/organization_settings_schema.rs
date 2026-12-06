use schemars::schema_for;
use serde_json::json;
use taff_contract::{OrganizationSettings, OrganizationSettingsEdit};

fn main() -> Result<(), serde_json::Error> {
    let schemas = json!({
        "settings": schema_for!(OrganizationSettings),
        "edit": schema_for!(OrganizationSettingsEdit),
    });
    println!("{}", serde_json::to_string_pretty(&schemas)?);
    Ok(())
}
