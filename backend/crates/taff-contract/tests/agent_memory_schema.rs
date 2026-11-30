use schemars::schema_for;
use serde_json::{Value, json};
use taff_contract::{AgentMemory, AgentMemoryEdit, AgentMemoryInput};

#[test]
fn generated_agent_memory_schemas_are_current() {
    let committed: Value = serde_json::from_str(include_str!(
        "../../../../packages/schemas/generated/agent-memory.json"
    ))
    .unwrap();
    assert_eq!(
        committed,
        json!({
            "memory": schema_for!(AgentMemory),
            "list": schema_for!(Vec<AgentMemory>),
            "input": schema_for!(AgentMemoryInput),
            "edit": schema_for!(AgentMemoryEdit),
        })
    );
}
