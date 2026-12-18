use schemars::schema_for;
use serde_json::json;
use taff_contract::{
    FieldDefinition, FieldDefinitionEdit, FieldDefinitionInput, FieldValue, FieldValueInput,
    TargetFields,
};

fn main() -> Result<(), serde_json::Error> {
    let schemas = json!({
        "definition": schema_for!(FieldDefinition),
        "list": schema_for!(Vec<FieldDefinition>),
        "input": schema_for!(FieldDefinitionInput),
        "edit": schema_for!(FieldDefinitionEdit),
        "value": schema_for!(FieldValue),
        "valueInput": schema_for!(FieldValueInput),
        "target": schema_for!(TargetFields),
    });
    println!("{}", serde_json::to_string_pretty(&schemas)?);
    Ok(())
}
