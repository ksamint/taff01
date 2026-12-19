use schemars::schema_for;
use serde_json::{Value, json};
use taff_contract::{HillMove, HillTarget, ProjectHill};

#[test]
fn generated_hill_schemas_are_current() {
    let committed: Value = serde_json::from_str(include_str!(
        "../../../../packages/schemas/generated/hill.json"
    ))
    .unwrap();
    assert_eq!(
        committed,
        json!({
        "target": schema_for!(HillTarget),
        "project": schema_for!(ProjectHill),
        "move": schema_for!(HillMove),
        })
    );
}
