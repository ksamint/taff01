use schemars::schema_for;
use serde_json::{Value, json};
use taff_contract::{Collection, CollectionEdit, CollectionInput};

#[test]
fn generated_collection_schemas_are_current() {
    let committed: Value = serde_json::from_str(include_str!(
        "../../../../packages/schemas/generated/collection.json"
    ))
    .unwrap();
    assert_eq!(
        committed,
        json!({
            "collection": schema_for!(Collection),
            "list": schema_for!(Vec<Collection>),
            "input": schema_for!(CollectionInput),
            "edit": schema_for!(CollectionEdit),
        })
    );
}
