use schemars::schema_for;
use serde_json::{Value, json};
use taff_contract::{Dashboard, DashboardData, DashboardEdit, DashboardInput};

#[test]
fn generated_dashboard_schemas_are_current() {
    let committed: Value = serde_json::from_str(include_str!(
        "../../../../packages/schemas/generated/dashboard.json"
    ))
    .unwrap();
    assert_eq!(
        committed,
        json!({
            "dashboard": schema_for!(Dashboard),
            "list": schema_for!(Vec<Dashboard>),
            "input": schema_for!(DashboardInput),
            "edit": schema_for!(DashboardEdit),
            "data": schema_for!(DashboardData),
        })
    );
}
