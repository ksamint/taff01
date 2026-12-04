use schemars::schema_for;
use serde_json::json;
use taff_contract::{Team, TeamEdit, TeamInput};

fn main() -> Result<(), serde_json::Error> {
    let schemas = json!({
        "team": schema_for!(Team),
        "list": schema_for!(Vec<Team>),
        "input": schema_for!(TeamInput),
        "edit": schema_for!(TeamEdit),
    });
    println!("{}", serde_json::to_string_pretty(&schemas)?);
    Ok(())
}
