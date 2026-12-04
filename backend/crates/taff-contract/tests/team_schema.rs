use schemars::schema_for;
use serde_json::{Value, json};
use taff_contract::{Team, TeamEdit, TeamInput};

#[test]
fn generated_team_schemas_are_current() {
    let committed: Value = serde_json::from_str(include_str!(
        "../../../../packages/schemas/generated/team.json"
    ))
    .unwrap();
    assert_eq!(
        committed,
        json!({
            "team": schema_for!(Team),
            "list": schema_for!(Vec<Team>),
            "input": schema_for!(TeamInput),
            "edit": schema_for!(TeamEdit),
        })
    );
}
