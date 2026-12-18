use schemars::schema_for;
use serde_json::{Value, json};
use taff_contract::{
    AgentBaselines, BaselineComparison, PlanBaseline, PlanBaselineInput, ProjectBaselines,
};

#[test]
fn generated_plan_baseline_schemas_are_current() {
    let committed: Value = serde_json::from_str(include_str!(
        "../../../../packages/schemas/generated/plan-baseline.json"
    ))
    .unwrap();
    assert_eq!(
        committed,
        json!({
            "baseline": schema_for!(PlanBaseline),
            "project": schema_for!(ProjectBaselines),
            "input": schema_for!(PlanBaselineInput),
            "comparison": schema_for!(BaselineComparison),
            "agent": schema_for!(AgentBaselines),
        })
    );
}
