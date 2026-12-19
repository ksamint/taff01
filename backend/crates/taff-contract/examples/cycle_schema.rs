use schemars::schema_for;
use serde_json::json;
use taff_contract::{
    AgentCycle, Cycle, CycleClose, CycleDetail, CycleEdit, CycleInput, TeamCycles,
};

fn main() -> Result<(), serde_json::Error> {
    let schemas = json!({
        "cycle": schema_for!(Cycle),
        "team": schema_for!(TeamCycles),
        "detail": schema_for!(CycleDetail),
        "input": schema_for!(CycleInput),
        "edit": schema_for!(CycleEdit),
        "close": schema_for!(CycleClose),
        "agent": schema_for!(Vec<AgentCycle>),
    });
    println!("{}", serde_json::to_string_pretty(&schemas)?);
    Ok(())
}
