use schemars::schema_for;
use serde_json::json;
use taff_contract::{AgentMemory, AgentMemoryEdit, AgentMemoryInput};

fn main() -> Result<(), serde_json::Error> {
    let schemas = json!({
        "memory": schema_for!(AgentMemory),
        "list": schema_for!(Vec<AgentMemory>),
        "input": schema_for!(AgentMemoryInput),
        "edit": schema_for!(AgentMemoryEdit),
    });
    println!("{}", serde_json::to_string_pretty(&schemas)?);
    Ok(())
}
