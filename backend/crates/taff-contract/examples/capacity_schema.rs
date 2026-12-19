use schemars::schema_for;
use serde_json::json;
use taff_contract::{CapacityInput, CapacityView, MemberCapacity};

fn main() -> Result<(), serde_json::Error> {
    let schemas = json!({
        "view": schema_for!(CapacityView),
        "input": schema_for!(CapacityInput),
        "record": schema_for!(MemberCapacity),
    });
    println!("{}", serde_json::to_string_pretty(&schemas)?);
    Ok(())
}
