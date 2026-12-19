use schemars::schema_for;
use serde_json::json;
use taff_contract::{HillMove, HillTarget, ProjectHill};

fn main() -> Result<(), serde_json::Error> {
    let schemas = json!({
        "target": schema_for!(HillTarget),
        "project": schema_for!(ProjectHill),
        "move": schema_for!(HillMove),
    });
    println!("{}", serde_json::to_string_pretty(&schemas)?);
    Ok(())
}
