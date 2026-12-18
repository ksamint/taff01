use schemars::schema_for;
use serde_json::json;
use taff_contract::{Goal, GoalEdit, GoalInput, GoalLinkInput, GoalUpdate, GoalUpdateInput};

fn main() -> Result<(), serde_json::Error> {
    let schemas = json!({
        "goal": schema_for!(Goal),
        "list": schema_for!(Vec<Goal>),
        "input": schema_for!(GoalInput),
        "edit": schema_for!(GoalEdit),
        "link": schema_for!(GoalLinkInput),
        "update": schema_for!(GoalUpdate),
        "updates": schema_for!(Vec<GoalUpdate>),
        "updateInput": schema_for!(GoalUpdateInput),
    });
    println!("{}", serde_json::to_string_pretty(&schemas)?);
    Ok(())
}
