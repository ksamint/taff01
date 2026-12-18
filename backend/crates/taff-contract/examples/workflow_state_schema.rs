use schemars::schema_for;
use serde_json::json;
use taff_contract::{
    ScopeStates, TaskState, TaskStateInput, WorkflowState, WorkflowStateEdit, WorkflowStateInput,
};

fn main() -> Result<(), serde_json::Error> {
    let schemas = json!({
        "state": schema_for!(WorkflowState),
        "scope": schema_for!(ScopeStates),
        "input": schema_for!(WorkflowStateInput),
        "edit": schema_for!(WorkflowStateEdit),
        "task": schema_for!(TaskState),
        "taskInput": schema_for!(TaskStateInput),
        "list": schema_for!(Vec<WorkflowState>),
    });
    println!("{}", serde_json::to_string_pretty(&schemas)?);
    Ok(())
}
