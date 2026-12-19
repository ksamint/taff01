use schemars::schema_for;
use serde_json::json;
use taff_contract::CombinedTimeline;

fn main() -> Result<(), serde_json::Error> {
    let schemas = json!({ "timeline": schema_for!(CombinedTimeline) });
    println!("{}", serde_json::to_string_pretty(&schemas)?);
    Ok(())
}
