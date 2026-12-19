use schemars::schema_for;
use serde_json::{Value, json};
use taff_contract::CombinedTimeline;

#[test]
fn generated_combined_timeline_schema_is_current() {
    let committed: Value = serde_json::from_str(include_str!(
        "../../../../packages/schemas/generated/combined-timeline.json"
    ))
    .unwrap();
    assert_eq!(
        committed,
        json!({ "timeline": schema_for!(CombinedTimeline) })
    );
}
