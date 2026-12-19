use schemars::schema_for;
use serde_json::{Value, json};
use taff_contract::{
    AgentCycle, Cycle, CycleClose, CycleDetail, CycleEdit, CycleInput, TeamCycles,
};

#[test]
fn generated_cycle_schemas_are_current() {
    let committed: Value = serde_json::from_str(include_str!(
        "../../../../packages/schemas/generated/cycle.json"
    ))
    .unwrap();
    assert_eq!(
        committed,
        json!({
            "cycle": schema_for!(Cycle),
            "team": schema_for!(TeamCycles),
            "detail": schema_for!(CycleDetail),
            "input": schema_for!(CycleInput),
            "edit": schema_for!(CycleEdit),
            "close": schema_for!(CycleClose),
            "agent": schema_for!(Vec<AgentCycle>),
        })
    );
}
