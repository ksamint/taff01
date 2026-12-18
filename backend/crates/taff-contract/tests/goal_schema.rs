use schemars::schema_for;
use serde_json::{Value, json};
use taff_contract::{Goal, GoalEdit, GoalInput, GoalLinkInput, GoalUpdate, GoalUpdateInput};

#[test]
fn generated_goal_schemas_are_current() {
    let committed: Value = serde_json::from_str(include_str!(
        "../../../../packages/schemas/generated/goal.json"
    ))
    .unwrap();
    assert_eq!(
        committed,
        json!({
            "goal": schema_for!(Goal),
            "list": schema_for!(Vec<Goal>),
            "input": schema_for!(GoalInput),
            "edit": schema_for!(GoalEdit),
            "link": schema_for!(GoalLinkInput),
            "update": schema_for!(GoalUpdate),
            "updates": schema_for!(Vec<GoalUpdate>),
            "updateInput": schema_for!(GoalUpdateInput),
        })
    );
}
