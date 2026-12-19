use schemars::schema_for;
use serde_json::json;
use taff_contract::{Appetite, AppetiteEdit, AppetiteInput, ProjectAppetites, ScopeInput};

fn main() -> Result<(), serde_json::Error> {
    let schemas = json!({
        "appetite": schema_for!(Appetite),
        "project": schema_for!(ProjectAppetites),
        "input": schema_for!(AppetiteInput),
        "edit": schema_for!(AppetiteEdit),
        "scope": schema_for!(ScopeInput),
        "agent": schema_for!(Vec<Appetite>),
    });
    println!("{}", serde_json::to_string_pretty(&schemas)?);
    Ok(())
}
