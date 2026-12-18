// Spec docs/spec/work-structure.md WS-8 (plan 0005 W6): admins define typed
// fields for tasks or projects; the people who may edit a task or manage a
// project set its values; anyone in the organization but a guest reads them.
use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Method, Request, StatusCode, header},
};
use base64::{Engine, engine::general_purpose::STANDARD};
use hmac::{Hmac, Mac};
use serde_json::{Value, json};
use sha2::Sha256;
use sqlx::{PgPool, postgres::PgConnectOptions};
use taff_api::{AppState, router};
use taff_db::Db;
use tower::ServiceExt;
use uuid::Uuid;

const FIXTURE_SECRET: &str = "taff-fields-fixture-secret-not-for-production";
const ORIGIN: &str = "http://localhost:3000";
const BASE: &str = "/api/fields";

async fn request(
    app: &Router,
    user: &str,
    method: Method,
    path: &str,
    input: Value,
    status: StatusCode,
) -> Value {
    let token = format!("field-fixture-{user}");
    let mut signer = Hmac::<Sha256>::new_from_slice(FIXTURE_SECRET.as_bytes()).unwrap();
    signer.update(token.as_bytes());
    let signature = STANDARD.encode(signer.finalize().into_bytes());
    let request = Request::builder()
        .method(method.clone())
        .uri(path)
        .header(header::ORIGIN, ORIGIN)
        .header(header::CONTENT_TYPE, "application/json")
        .header(
            header::COOKIE,
            format!("better-auth.session_token={token}.{signature}"),
        );
    let body = if input.is_null() {
        Body::empty()
    } else {
        Body::from(input.to_string())
    };
    let response = app
        .clone()
        .oneshot(request.body(body).unwrap())
        .await
        .unwrap();
    let actual = response.status();
    let body = to_bytes(response.into_body(), 1 << 20).await.unwrap();
    assert_eq!(actual, status, "{user} {method} {path}: {body:?}");
    if body.is_empty() {
        Value::Null
    } else {
        serde_json::from_slice(&body).unwrap()
    }
}

fn id(value: &Value) -> String {
    value["id"].as_str().unwrap().to_owned()
}

#[tokio::test]
async fn fields_check_values_and_follow_current_authority() {
    let Ok(database) = std::env::var("TEST_DATABASE_URL") else {
        assert!(
            std::env::var_os("TAFF_REQUIRE_SQL_PARITY").is_none(),
            "fields integration requires TEST_DATABASE_URL"
        );
        return;
    };
    let options: PgConnectOptions = database.parse().expect("valid test database URL");
    assert!(
        matches!(
            options.get_host(),
            "localhost" | "127.0.0.1" | "::1" | "[::1]"
        ) && options.get_socket().is_none()
            && options
                .get_database()
                .is_some_and(|name| name.ends_with("_test")),
        "fields integration requires a loopback _test database"
    );
    let pool = PgPool::connect_with(options).await.unwrap();
    let schema = format!("fields_{}", Uuid::new_v4().simple());
    let [
        workspace,
        outside,
        alpha,
        old_project,
        foreign_project,
        mine,
        theirs,
        foreign_task,
        admin,
        member,
        colleague,
        guest,
        agent,
        stranger,
    ] = std::array::from_fn(|_| Uuid::new_v4());
    let mut fixture = pool.begin().await.unwrap();
    sqlx::raw_sql(&format!(
        "CREATE SCHEMA {schema}; SET LOCAL search_path TO {schema}"
    ))
    .execute(&mut *fixture)
    .await
    .unwrap();
    for table in [
        "users",
        "sessions",
        "workspaces",
        "members",
        "projects",
        "tasks",
        "field_definitions",
        "field_values",
        "activity",
    ] {
        sqlx::query(&format!(
            "CREATE TABLE {table} (LIKE public.{table} INCLUDING ALL)"
        ))
        .execute(&mut *fixture)
        .await
        .unwrap();
    }
    // The keys migration 0055 relies on.
    sqlx::raw_sql(
        "ALTER TABLE field_values ADD FOREIGN KEY (workspace_id, definition_id)
           REFERENCES field_definitions (workspace_id, id) ON DELETE CASCADE;
         ALTER TABLE field_values ADD FOREIGN KEY (workspace_id, task_id)
           REFERENCES tasks (workspace_id, id) ON DELETE CASCADE;
         ALTER TABLE field_values ADD FOREIGN KEY (workspace_id, project_id)
           REFERENCES projects (workspace_id, id) ON DELETE CASCADE;",
    )
    .execute(&mut *fixture)
    .await
    .unwrap();
    for table in ["field_definitions", "field_values"] {
        sqlx::query(&format!(
            "CREATE TRIGGER {table}_audit_change AFTER INSERT OR UPDATE OR DELETE
             ON {table} FOR EACH ROW EXECUTE FUNCTION public.taff_audit_change()"
        ))
        .execute(&mut *fixture)
        .await
        .unwrap();
    }
    let people = [
        "admin",
        "demoted",
        "member",
        "colleague",
        "guest",
        "outsider",
    ];
    sqlx::query(
        "INSERT INTO users (id,name,email,tz)
         SELECT name, name, name || '@fixture.invalid', 'UTC' FROM unnest($1::text[]) AS users(name)",
    )
    .bind(people)
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO sessions (id,user_id,token,expires_at)
         SELECT name,name,'field-fixture-' || name,now() + interval '1 hour'
         FROM unnest($1::text[]) AS users(name)",
    )
    .bind(people)
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query("INSERT INTO workspaces (id,name) VALUES ($1,'Fields'),($2,'Outside')")
        .bind(workspace)
        .bind(outside)
        .execute(&mut *fixture)
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO members (id,workspace_id,user_id,name,kind,role) VALUES
         ($3,$1,'admin','Admin','person','admin'),
         (gen_random_uuid(),$1,'demoted','Demoted','person','admin'),
         ($4,$1,'member','Member','person','member'),
         ($5,$1,'colleague','Colleague','person','member'),
         ($6,$1,'guest','Guest','person','guest'),
         ($7,$1,NULL,'Agent','agent','member'),
         ($8,$2,'outsider','Outsider','person','admin')",
    )
    .bind(workspace)
    .bind(outside)
    .bind(admin)
    .bind(member)
    .bind(colleague)
    .bind(guest)
    .bind(agent)
    .bind(stranger)
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO projects (id,workspace_id,name,archived) VALUES
         ($1,$4,'Alpha',false),($2,$4,'Old',true),($3,$5,'Foreign',false)",
    )
    .bind(alpha)
    .bind(old_project)
    .bind(foreign_project)
    .bind(workspace)
    .bind(outside)
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO tasks (id,workspace_id,project_id,owner_id,number,title,status) VALUES
         ($1,$4,$6,$7,1,'Mine','todo'),($2,$4,$6,$8,2,'Theirs','todo'),
         ($3,$5,$9,$10,1,'Foreign','todo')",
    )
    .bind(mine)
    .bind(theirs)
    .bind(foreign_task)
    .bind(workspace)
    .bind(outside)
    .bind(alpha)
    .bind(member)
    .bind(colleague)
    .bind(foreign_project)
    .bind(stranger)
    .execute(&mut *fixture)
    .await
    .unwrap();
    fixture.commit().await.unwrap();

    let mut scoped: url::Url = database.parse().unwrap();
    scoped
        .query_pairs_mut()
        .append_pair("options[search_path]", &schema);
    let test_pool = pool.clone();
    let test_schema = schema.clone();
    let result = tokio::spawn(async move {
        let app = router().with_state(
            AppState::new(
                Db::connect(scoped.as_str()).await.unwrap(),
                FIXTURE_SECRET.into(),
                &ORIGIN.parse().unwrap(),
            )
            .unwrap(),
        );
        let list = format!("{BASE}?workspaceId={workspace}");
        let define = |target: &str, name: &str, kind: &str, choices: Value| {
            json!({"workspaceId": workspace, "target": target, "name": name,
                   "valueType": kind, "choices": choices})
        };
        let value = |field: &str, target: Uuid| format!("{BASE}/{field}/values/{target}");

        // WS-8.1: only a human admin defines.
        for user in ["member", "guest"] {
            request(&app, user, Method::POST, BASE, define("task", "Nope", "text", json!([])), StatusCode::FORBIDDEN)
                .await;
        }
        request(&app, "outsider", Method::POST, BASE, define("task", "Nope", "text", json!([])), StatusCode::NOT_FOUND)
            .await;
        let estimate = request(&app, "admin", Method::POST, BASE, define("task", " Estimate ", "number", json!([])), StatusCode::CREATED)
            .await;
        assert_eq!(estimate["name"], "Estimate");
        assert_eq!(estimate["target"], "task");
        assert_eq!(estimate["valueType"], "number");
        let estimate_id = id(&estimate);
        let size = request(
            &app,
            "admin",
            Method::POST,
            BASE,
            define("task", "Size", "choice", json!([{"label": "S"}, {"label": " M "}, {"label": "L"}])),
            StatusCode::CREATED,
        )
        .await;
        let size_id = id(&size);
        let choice = |index: usize| size["choices"][index]["id"].as_str().unwrap().to_owned();
        assert_eq!(size["choices"][1]["label"], "M");
        let mut fields = Vec::new();
        for (name, kind) in [("Notes", "text"), ("Start", "date"), ("Reviewer", "person"), ("Billable", "boolean")] {
            fields.push(id(&request(&app, "admin", Method::POST, BASE, define("task", name, kind, json!([])), StatusCode::CREATED).await));
        }
        let [notes, start, reviewer, billable] = [&fields[0], &fields[1], &fields[2], &fields[3]];
        let region = request(&app, "admin", Method::POST, BASE, define("project", "Region", "text", json!([])), StatusCode::CREATED)
            .await;
        let region_id = id(&region);

        for invalid in [
            define("task", " ", "text", json!([])),
            define("task", &"x".repeat(61), "text", json!([])),
            define("task", "Choices on text", "text", json!([{"label": "A"}])),
            define("task", "No choices", "choice", json!([])),
            define("task", "Twice", "choice", json!([{"label": "A"}, {"label": "a"}])),
            define("task", "Given id", "choice", json!([{"id": Uuid::new_v4(), "label": "A"}])),
            define("sprint", "Target", "text", json!([])),
            define("task", "Type", "money", json!([])),
        ] {
            request(&app, "admin", Method::POST, BASE, invalid, StatusCode::BAD_REQUEST).await;
        }
        // Names are unique among active fields of one target, regardless of case.
        request(&app, "admin", Method::POST, BASE, define("task", "ESTIMATE", "text", json!([])), StatusCode::CONFLICT)
            .await;
        request(&app, "admin", Method::POST, BASE, define("project", "Estimate", "text", json!([])), StatusCode::CREATED)
            .await;

        // WS-8.2: anyone but a guest reads definitions; a guest and a stranger do not.
        let all = request(&app, "colleague", Method::GET, &list, Value::Null, StatusCode::OK).await;
        assert_eq!(all.as_array().unwrap().len(), 8);
        request(&app, "guest", Method::GET, &list, Value::Null, StatusCode::FORBIDDEN).await;
        for user in ["guest", "outsider"] {
            request(&app, user, Method::GET, &format!("{BASE}/{estimate_id}"), Value::Null, StatusCode::NOT_FOUND)
                .await;
            request(&app, user, Method::GET, &format!("{BASE}/values?taskId={mine}"), Value::Null, StatusCode::NOT_FOUND)
                .await;
        }

        // Task values: the task's owner and an admin set them; another member may not.
        let set = |input: Value| json!({"value": input});
        request(&app, "colleague", Method::PUT, &value(&estimate_id, mine), set(json!(3)), StatusCode::FORBIDDEN)
            .await;
        request(&app, "guest", Method::PUT, &value(&estimate_id, mine), set(json!(3)), StatusCode::NOT_FOUND)
            .await;
        let saved = request(&app, "member", Method::PUT, &value(&estimate_id, mine), set(json!(3.5)), StatusCode::OK)
            .await;
        assert_eq!(saved["value"], 3.5);
        assert_eq!(saved["targetId"], json!(mine));
        assert_eq!(saved["version"], 1);
        let saved = request(&app, "admin", Method::PUT, &value(&estimate_id, mine), set(json!(5)), StatusCode::OK)
            .await;
        assert_eq!(saved["version"], 2, "a second write replaces the value");
        request(&app, "member", Method::PUT, &value(&size_id, mine), set(json!(choice(1))), StatusCode::OK)
            .await;
        request(&app, "member", Method::PUT, &value(notes, mine), set(json!("  Call the client ")), StatusCode::OK)
            .await;
        request(&app, "member", Method::PUT, &value(start, mine), set(json!("2027-02-28")), StatusCode::OK)
            .await;
        request(&app, "member", Method::PUT, &value(reviewer, mine), set(json!(colleague)), StatusCode::OK)
            .await;
        request(&app, "member", Method::PUT, &value(billable, mine), set(json!(false)), StatusCode::OK)
            .await;
        // Each type checks its value.
        for (field, invalid) in [
            (estimate_id.as_str(), json!("3")),
            (estimate_id.as_str(), json!(2e12)),
            (estimate_id.as_str(), Value::Null),
            (size_id.as_str(), json!("S")),
            (size_id.as_str(), json!(Uuid::new_v4())),
            (notes.as_str(), json!(" ")),
            (notes.as_str(), json!("n".repeat(501))),
            (start.as_str(), json!("2027-02-30")),
            (start.as_str(), json!("2027-2-3")),
            (reviewer.as_str(), json!(agent)),
            (reviewer.as_str(), json!(stranger)),
            (billable.as_str(), json!("true")),
        ] {
            request(&app, "member", Method::PUT, &value(field, mine), set(invalid), StatusCode::BAD_REQUEST)
                .await;
        }
        // A field of one target does not take the other; foreign or unknown targets do not exist.
        request(&app, "admin", Method::PUT, &value(&estimate_id, alpha), set(json!(1)), StatusCode::NOT_FOUND)
            .await;
        request(&app, "admin", Method::PUT, &value(&region_id, mine), set(json!("Asia")), StatusCode::NOT_FOUND)
            .await;
        request(&app, "admin", Method::PUT, &value(&estimate_id, foreign_task), set(json!(1)), StatusCode::NOT_FOUND)
            .await;
        request(&app, "outsider", Method::PUT, &value(&estimate_id, mine), set(json!(1)), StatusCode::NOT_FOUND)
            .await;

        // Project values: an admin sets them (project:manage); a member does not.
        request(&app, "member", Method::PUT, &value(&region_id, alpha), set(json!("Asia")), StatusCode::FORBIDDEN)
            .await;
        request(&app, "admin", Method::PUT, &value(&region_id, alpha), set(json!("Asia")), StatusCode::OK)
            .await;
        request(&app, "admin", Method::PUT, &value(&region_id, old_project), set(json!("Asia")), StatusCode::NOT_FOUND)
            .await;
        request(&app, "admin", Method::PUT, &value(&region_id, foreign_project), set(json!("Asia")), StatusCode::NOT_FOUND)
            .await;
        let project = request(&app, "colleague", Method::GET, &format!("{BASE}/values?projectId={alpha}"), Value::Null, StatusCode::OK)
            .await;
        assert_eq!(project["values"][0]["value"], "Asia");
        assert_eq!(project["definitions"].as_array().unwrap().len(), 2, "Estimate and Region");

        // Anyone but a guest reads a task's values.
        let task = request(&app, "colleague", Method::GET, &format!("{BASE}/values?taskId={mine}"), Value::Null, StatusCode::OK)
            .await;
        assert_eq!(task["definitions"].as_array().unwrap().len(), 6);
        let values = task["values"].as_array().unwrap();
        assert_eq!(values.len(), 6);
        let of = |field: &str| values.iter().find(|item| item["definitionId"] == json!(field)).unwrap()["value"].clone();
        assert_eq!(of(notes), "Call the client");
        assert_eq!(of(&size_id), json!(choice(1)));
        assert_eq!(of(billable), false);
        request(&app, "colleague", Method::GET, &format!("{BASE}/values?taskId={mine}&projectId={alpha}"), Value::Null, StatusCode::BAD_REQUEST)
            .await;
        request(&app, "colleague", Method::GET, &format!("{BASE}/values"), Value::Null, StatusCode::BAD_REQUEST)
            .await;

        // Choices: every choice stays; an archived one stays on its values and cannot be chosen again.
        let edit = |field: &Value, change: Value| {
            let mut body = json!({
                "version": field["version"],
                "name": field["name"],
                "choices": field["choices"],
                "archived": !field["archivedAt"].is_null(),
            });
            for (key, value) in change.as_object().unwrap() {
                body[key] = value.clone();
            }
            body
        };
        let size_path = format!("{BASE}/{size_id}");
        request(&app, "member", Method::PATCH, &size_path, edit(&size, json!({"name": "Mine"})), StatusCode::FORBIDDEN)
            .await;
        request(&app, "admin", Method::PATCH, &size_path, edit(&size, json!({"version": 9})), StatusCode::CONFLICT)
            .await;
        let dropped = json!([size["choices"][0], size["choices"][2]]);
        let all_archived = json!(size["choices"].as_array().unwrap().iter().map(|choice| {
            let mut choice = choice.clone();
            choice["archived"] = json!(true);
            choice
        }).collect::<Vec<_>>());
        for invalid in [
            edit(&size, json!({"choices": dropped})),
            edit(&size, json!({"choices": all_archived})),
            edit(&estimate, json!({"choices": [{"label": "A"}]})),
            edit(&size, json!({"name": ""})),
        ] {
            let path = if invalid["choices"] == json!([{"label": "A"}]) { format!("{BASE}/{estimate_id}") } else { size_path.clone() };
            request(&app, "admin", Method::PATCH, &path, invalid, StatusCode::BAD_REQUEST).await;
        }
        let mut choices = size["choices"].as_array().unwrap().clone();
        choices[1]["archived"] = json!(true);
        choices.push(json!({"label": "XL"}));
        let size = request(&app, "admin", Method::PATCH, &size_path, edit(&size, json!({"name": "T-shirt size", "choices": choices})), StatusCode::OK)
            .await;
        assert_eq!(size["name"], "T-shirt size");
        assert_eq!(size["choices"].as_array().unwrap().len(), 4);
        assert_eq!(size["choices"][1]["archived"], true);
        request(&app, "member", Method::PUT, &value(&size_id, mine), set(json!(choice(1))), StatusCode::BAD_REQUEST)
            .await;
        let task = request(&app, "member", Method::GET, &format!("{BASE}/values?taskId={mine}"), Value::Null, StatusCode::OK)
            .await;
        assert!(task["values"].as_array().unwrap().iter().any(|item| item["value"] == json!(choice(1))), "the archived choice stays on its value");
        request(&app, "member", Method::PUT, &value(&size_id, mine), set(json!(size["choices"][3]["id"])), StatusCode::OK)
            .await;

        // Archived definitions keep their values readable, take no new value and can be cleared.
        let notes_field = request(&app, "admin", Method::GET, &format!("{BASE}/{notes}"), Value::Null, StatusCode::OK).await;
        let archived = request(&app, "admin", Method::PATCH, &format!("{BASE}/{notes}"), edit(&notes_field, json!({"archived": true})), StatusCode::OK)
            .await;
        assert!(archived["archivedAt"].is_string());
        request(&app, "member", Method::PUT, &value(notes, mine), set(json!("Again")), StatusCode::CONFLICT)
            .await;
        request(&app, "admin", Method::POST, BASE, define("task", "Notes", "text", json!([])), StatusCode::CREATED)
            .await;
        let task = request(&app, "colleague", Method::GET, &format!("{BASE}/values?taskId={mine}"), Value::Null, StatusCode::OK)
            .await;
        assert!(task["definitions"].as_array().unwrap().iter().any(|item| item["id"] == json!(notes) && item["archivedAt"].is_string()));
        let other = request(&app, "colleague", Method::GET, &format!("{BASE}/values?taskId={theirs}"), Value::Null, StatusCode::OK)
            .await;
        assert!(other["definitions"].as_array().unwrap().iter().all(|item| item["id"] != json!(notes)), "an archived field without a value is not offered");
        // Restoring would clash with the new active Notes.
        request(&app, "admin", Method::PATCH, &format!("{BASE}/{notes}"), edit(&archived, json!({"archived": false})), StatusCode::CONFLICT)
            .await;
        request(&app, "colleague", Method::DELETE, &value(notes, mine), Value::Null, StatusCode::FORBIDDEN)
            .await;
        request(&app, "member", Method::DELETE, &value(notes, mine), Value::Null, StatusCode::NO_CONTENT)
            .await;
        request(&app, "member", Method::DELETE, &value(notes, mine), Value::Null, StatusCode::NO_CONTENT)
            .await;

        // A colleague owns their task; losing the role or the organization removes the authority.
        request(&app, "colleague", Method::PUT, &value(&estimate_id, theirs), set(json!(1)), StatusCode::OK)
            .await;
        sqlx::query(&format!("UPDATE {test_schema}.members SET role = 'guest' WHERE id = $1"))
            .bind(colleague)
            .execute(&test_pool)
            .await
            .unwrap();
        request(&app, "colleague", Method::PUT, &value(&estimate_id, theirs), set(json!(2)), StatusCode::NOT_FOUND)
            .await;
        request(&app, "colleague", Method::GET, &format!("{BASE}/values?taskId={theirs}"), Value::Null, StatusCode::NOT_FOUND)
            .await;
        sqlx::query(&format!("UPDATE {test_schema}.members SET role = 'member' WHERE id = $1"))
            .bind(colleague)
            .execute(&test_pool)
            .await
            .unwrap();
        request(&app, "demoted", Method::PUT, &value(&estimate_id, theirs), set(json!(4)), StatusCode::OK)
            .await;
        sqlx::query(&format!(
            "UPDATE {test_schema}.members SET role = 'member' WHERE user_id = 'demoted'"
        ))
        .execute(&test_pool)
        .await
        .unwrap();
        request(&app, "demoted", Method::PUT, &value(&estimate_id, theirs), set(json!(5)), StatusCode::FORBIDDEN)
            .await;
        request(&app, "demoted", Method::POST, BASE, define("task", "Late", "text", json!([])), StatusCode::FORBIDDEN)
            .await;
        request(&app, "demoted", Method::GET, &list, Value::Null, StatusCode::OK).await;

        // An archived task takes no value and shows none.
        sqlx::query(&format!("UPDATE {test_schema}.tasks SET archived_at = now() WHERE id = $1"))
            .bind(theirs)
            .execute(&test_pool)
            .await
            .unwrap();
        request(&app, "admin", Method::PUT, &value(&estimate_id, theirs), set(json!(6)), StatusCode::NOT_FOUND)
            .await;
        request(&app, "admin", Method::GET, &format!("{BASE}/values?taskId={theirs}"), Value::Null, StatusCode::NOT_FOUND)
            .await;

        // Malformed requests.
        request(&app, "admin", Method::GET, &format!("{BASE}/not-a-uuid"), Value::Null, StatusCode::BAD_REQUEST)
            .await;
        request(&app, "admin", Method::PUT, &value(&estimate_id, mine), json!({"value": 1, "extra": 1}), StatusCode::BAD_REQUEST)
            .await;

        // Fields change nothing outside their two tables.
        let audit: Vec<String> = sqlx::query_scalar(&format!(
            "SELECT DISTINCT action FROM {test_schema}.activity WHERE workspace_id=$1 ORDER BY action",
        ))
        .bind(workspace)
        .fetch_all(&test_pool)
        .await
        .unwrap();
        for action in [
            "field_definitions.insert",
            "field_definitions.update",
            "field_values.insert",
            "field_values.update",
            "field_values.delete",
        ] {
            assert!(audit.iter().any(|item| item == action), "{action} audited");
        }
        assert!(
            audit.iter().all(|action| action.starts_with("field_definitions.")
                || action.starts_with("field_values.")),
            "{audit:?}"
        );
    })
    .await;
    sqlx::raw_sql(&format!("DROP SCHEMA {schema} CASCADE"))
        .execute(&pool)
        .await
        .unwrap();
    result.unwrap();
}
