use schemars::schema_for;
use serde_json::json;
use taff_contract::{Dashboard, DashboardData, DashboardEdit, DashboardInput};

fn main() -> Result<(), serde_json::Error> {
    let schemas = json!({
        "dashboard": schema_for!(Dashboard),
        "list": schema_for!(Vec<Dashboard>),
        "input": schema_for!(DashboardInput),
        "edit": schema_for!(DashboardEdit),
        "data": schema_for!(DashboardData),
    });
    println!("{}", serde_json::to_string_pretty(&schemas)?);
    Ok(())
}
