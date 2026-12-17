use schemars::schema_for;
use serde_json::json;
use taff_contract::{Collection, CollectionEdit, CollectionInput};

fn main() -> Result<(), serde_json::Error> {
    let schemas = json!({
        "collection": schema_for!(Collection),
        "list": schema_for!(Vec<Collection>),
        "input": schema_for!(CollectionInput),
        "edit": schema_for!(CollectionEdit),
    });
    println!("{}", serde_json::to_string_pretty(&schemas)?);
    Ok(())
}
