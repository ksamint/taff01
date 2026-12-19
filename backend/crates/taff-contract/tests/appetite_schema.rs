use schemars::schema_for;
use serde_json::{Value, json};
use taff_contract::{Appetite, AppetiteEdit, AppetiteInput, ProjectAppetites, ScopeInput};

#[test]
fn generated_appetite_schemas_are_current() {
    let committed: Value = serde_json::from_str(include_str!(
        "../../../../packages/schemas/generated/appetite.json"
    ))
    .unwrap();
    assert_eq!(
        committed,
        json!({
        "appetite": schema_for!(Appetite),
        "project": schema_for!(ProjectAppetites),
        "input": schema_for!(AppetiteInput),
        "edit": schema_for!(AppetiteEdit),
        "scope": schema_for!(ScopeInput),
        "agent": schema_for!(Vec<Appetite>),
        })
    );
}
