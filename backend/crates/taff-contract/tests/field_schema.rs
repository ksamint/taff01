use schemars::schema_for;
use serde_json::{Value, json};
use taff_contract::{
    FieldDefinition, FieldDefinitionEdit, FieldDefinitionInput, FieldValue, FieldValueInput,
    TargetFields,
};

#[test]
fn generated_field_schemas_are_current() {
    let committed: Value = serde_json::from_str(include_str!(
        "../../../../packages/schemas/generated/field.json"
    ))
    .unwrap();
    assert_eq!(
        committed,
        json!({
            "definition": schema_for!(FieldDefinition),
            "list": schema_for!(Vec<FieldDefinition>),
            "input": schema_for!(FieldDefinitionInput),
            "edit": schema_for!(FieldDefinitionEdit),
            "value": schema_for!(FieldValue),
            "valueInput": schema_for!(FieldValueInput),
            "target": schema_for!(TargetFields),
        })
    );
}
