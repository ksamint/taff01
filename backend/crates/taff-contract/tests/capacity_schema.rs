use schemars::schema_for;
use serde_json::{Value, json};
use taff_contract::{CapacityInput, CapacityView, MemberCapacity};

#[test]
fn generated_capacity_schemas_are_current() {
    let committed: Value = serde_json::from_str(include_str!(
        "../../../../packages/schemas/generated/capacity.json"
    ))
    .unwrap();
    assert_eq!(
        committed,
        json!({
        "view": schema_for!(CapacityView),
        "input": schema_for!(CapacityInput),
        "record": schema_for!(MemberCapacity),
        })
    );
}
