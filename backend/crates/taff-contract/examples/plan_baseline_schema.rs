use schemars::schema_for;
use serde_json::json;
use taff_contract::{
    AgentBaselines, BaselineComparison, PlanBaseline, PlanBaselineInput, ProjectBaselines,
};

fn main() -> Result<(), serde_json::Error> {
    let schemas = json!({
        "baseline": schema_for!(PlanBaseline),
        "project": schema_for!(ProjectBaselines),
        "input": schema_for!(PlanBaselineInput),
        "comparison": schema_for!(BaselineComparison),
        "agent": schema_for!(AgentBaselines),
    });
    println!("{}", serde_json::to_string_pretty(&schemas)?);
    Ok(())
}
