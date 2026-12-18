use schemars::schema_for;
use serde_json::{Value, json};
use taff_contract::{
    ScopeStates, TaskState, TaskStateInput, WorkflowState, WorkflowStateEdit, WorkflowStateInput,
};

#[test]
fn generated_workflow_state_schemas_are_current() {
    let committed: Value = serde_json::from_str(include_str!(
        "../../../../packages/schemas/generated/workflow-state.json"
    ))
    .unwrap();
    assert_eq!(
        committed,
        json!({
            "state": schema_for!(WorkflowState),
            "scope": schema_for!(ScopeStates),
            "input": schema_for!(WorkflowStateInput),
            "edit": schema_for!(WorkflowStateEdit),
            "task": schema_for!(TaskState),
            "taskInput": schema_for!(TaskStateInput),
            "list": schema_for!(Vec<WorkflowState>),
        })
    );
}
