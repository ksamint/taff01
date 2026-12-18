// Spec docs/spec/work-structure.md WS-5 (plan 0005 W3): anyone in the
// organization but a guest creates a goal and owns it; the owner and admins
// measure, link and edit it; only an admin hands it to another owner; anyone
// but a guest reads it. A goal hides nothing and grants nothing.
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

const FIXTURE_SECRET: &str = "taff-goals-fixture-secret-not-for-production";
const ORIGIN: &str = "http://localhost:3000";
const BASE: &str = "/api/goals";

async fn request(
    app: &Router,
    user: &str,
    method: Method,
    path: &str,
    input: Value,
    status: StatusCode,
) -> Value {
    let token = format!("goal-fixture-{user}");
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
async fn goals_measure_link_and_follow_current_authority() {
    let Ok(database) = std::env::var("TEST_DATABASE_URL") else {
        assert!(
            std::env::var_os("TAFF_REQUIRE_SQL_PARITY").is_none(),
            "goals integration requires TEST_DATABASE_URL"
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
        "goals integration requires a loopback _test database"
    );
    let pool = PgPool::connect_with(options).await.unwrap();
    let schema = format!("goals_{}", Uuid::new_v4().simple());
    let [
        workspace,
        outside,
        alpha,
        archived,
        foreign,
        growth,
        old_collection,
        admin,
        member,
        guest,
        agent,
        stranger,
        leaver,
        colleague,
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
        "collections",
        "goals",
        "goal_links",
        "goal_updates",
        "activity",
    ] {
        sqlx::query(&format!(
            "CREATE TABLE {table} (LIKE public.{table} INCLUDING ALL)"
        ))
        .execute(&mut *fixture)
        .await
        .unwrap();
    }
    // The keys migration 0054 relies on.
    sqlx::raw_sql(
        "ALTER TABLE goals ADD FOREIGN KEY (workspace_id, owner_member_id)
           REFERENCES members (workspace_id, id) ON DELETE SET NULL (owner_member_id);
         ALTER TABLE goal_links ADD FOREIGN KEY (workspace_id, goal_id)
           REFERENCES goals (workspace_id, id) ON DELETE CASCADE;
         ALTER TABLE goal_links ADD FOREIGN KEY (workspace_id, collection_id)
           REFERENCES collections (workspace_id, id) ON DELETE CASCADE;
         ALTER TABLE goal_links ADD FOREIGN KEY (workspace_id, project_id)
           REFERENCES projects (workspace_id, id) ON DELETE CASCADE;
         ALTER TABLE goal_updates ADD FOREIGN KEY (workspace_id, goal_id)
           REFERENCES goals (workspace_id, id) ON DELETE CASCADE;
         ALTER TABLE goal_updates ADD FOREIGN KEY (workspace_id, member_id)
           REFERENCES members (workspace_id, id) ON DELETE SET NULL (member_id);",
    )
    .execute(&mut *fixture)
    .await
    .unwrap();
    for table in ["goals", "goal_links", "goal_updates"] {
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
        "guest",
        "outsider",
        "leaver",
        "colleague",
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
         SELECT name,name,'goal-fixture-' || name,now() + interval '1 hour'
         FROM unnest($1::text[]) AS users(name)",
    )
    .bind(people)
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query("INSERT INTO workspaces (id,name) VALUES ($1,'Goals'),($2,'Outside')")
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
         ($5,$1,'guest','Guest','person','guest'),
         ($6,$1,NULL,'Agent','agent','member'),
         ($7,$2,'outsider','Outsider','person','admin'),
         ($8,$1,'leaver','Leaver','person','member'),
         ($9,$1,'colleague','Colleague','person','member')",
    )
    .bind(workspace)
    .bind(outside)
    .bind(admin)
    .bind(member)
    .bind(guest)
    .bind(agent)
    .bind(stranger)
    .bind(leaver)
    .bind(colleague)
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO projects (id,workspace_id,name,archived) VALUES
         ($1,$4,'Alpha',false),($2,$4,'Old',true),($3,$5,'Foreign',false)",
    )
    .bind(alpha)
    .bind(archived)
    .bind(foreign)
    .bind(workspace)
    .bind(outside)
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO collections (id,workspace_id,kind,name,archived_at) VALUES
         ($1,$3,'initiative','Growth',NULL),($2,$3,'portfolio','Retired',now())",
    )
    .bind(growth)
    .bind(old_collection)
    .bind(workspace)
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
        let create = |name: &str, unit: &str, start: f64, target: f64| {
            json!({"workspaceId": workspace, "name": name, "unit": unit,
                   "startValue": start, "targetValue": target})
        };

        // WS-5.1: anyone but a guest creates a goal and owns it.
        request(&app, "guest", Method::POST, BASE, create("Nope", "", 0.0, 1.0), StatusCode::FORBIDDEN)
            .await;
        request(&app, "outsider", Method::POST, BASE, create("Nope", "", 0.0, 1.0), StatusCode::NOT_FOUND)
            .await;
        let revenue = request(
            &app,
            "member",
            Method::POST,
            BASE,
            create(" Revenue ", " US$ ", 100.0, 250.5),
            StatusCode::CREATED,
        )
        .await;
        assert_eq!(revenue["name"], "Revenue");
        assert_eq!(revenue["unit"], "US$");
        assert_eq!(revenue["ownerMemberId"], json!(member));
        assert_eq!(revenue["currentValue"], 100.0, "a goal starts at its starting value");
        assert_eq!(revenue["measuredAt"], Value::Null);
        assert_eq!(revenue["links"], json!([]));
        let revenue_id = id(&revenue);
        let revenue_path = format!("{BASE}/{revenue_id}");
        let updates = format!("{revenue_path}/updates");
        let links = format!("{revenue_path}/links");

        for invalid in [
            create(" ", "", 0.0, 1.0),
            create(&"x".repeat(121), "", 0.0, 1.0),
            create("Unit", &"u".repeat(25), 0.0, 1.0),
            create("Flat", "", 5.0, 5.0),
            create("Huge", "", 0.0, 2e12),
        ] {
            request(&app, "member", Method::POST, BASE, invalid, StatusCode::BAD_REQUEST).await;
        }
        request(&app, "member", Method::POST, BASE, json!({"workspaceId": workspace, "name": "X", "startValue": 0, "targetValue": 1, "extra": 1}), StatusCode::BAD_REQUEST)
            .await;
        request(&app, "member", Method::POST, BASE, json!({"workspaceId": workspace, "name": "X", "startValue": "0", "targetValue": 1}), StatusCode::BAD_REQUEST)
            .await;

        // WS-5.2: anyone but a guest reads; a guest and a stranger do not.
        let goals = request(&app, "colleague", Method::GET, &list, Value::Null, StatusCode::OK).await;
        assert_eq!(goals.as_array().unwrap().len(), 1);
        request(&app, "colleague", Method::GET, &revenue_path, Value::Null, StatusCode::OK).await;
        request(&app, "guest", Method::GET, &list, Value::Null, StatusCode::FORBIDDEN).await;
        for user in ["guest", "outsider"] {
            request(&app, user, Method::GET, &revenue_path, Value::Null, StatusCode::NOT_FOUND).await;
            request(&app, user, Method::GET, &updates, Value::Null, StatusCode::NOT_FOUND).await;
        }

        // Updates: the owner and an admin measure; others may not.
        request(&app, "colleague", Method::POST, &updates, json!({"value": 120}), StatusCode::FORBIDDEN)
            .await;
        request(&app, "guest", Method::POST, &updates, json!({"value": 120}), StatusCode::NOT_FOUND)
            .await;
        let measured = request(&app, "member", Method::POST, &updates, json!({"value": 130, "note": " Q1 close "}), StatusCode::CREATED)
            .await;
        assert_eq!(measured["currentValue"], 130.0);
        assert!(measured["measuredAt"].is_string());
        assert_eq!(measured["version"], 2);
        let measured = request(&app, "admin", Method::POST, &updates, json!({"value": 145.25}), StatusCode::CREATED)
            .await;
        assert_eq!(measured["currentValue"], 145.25);
        for invalid in [json!({"value": 2e12}), json!({"value": 1, "note": "n".repeat(281)}), json!({"value": null})] {
            request(&app, "member", Method::POST, &updates, invalid, StatusCode::BAD_REQUEST).await;
        }
        let history = request(&app, "colleague", Method::GET, &updates, Value::Null, StatusCode::OK).await;
        let history = history.as_array().unwrap();
        assert_eq!(history.len(), 2);
        assert_eq!(history[0]["value"], 145.25, "newest first");
        assert_eq!(history[0]["memberId"], json!(admin));
        assert_eq!(history[1]["note"], "Q1 close");

        // Links: one target each, of this organization, active, linked once.
        request(&app, "colleague", Method::POST, &links, json!({"projectId": alpha}), StatusCode::FORBIDDEN)
            .await;
        let linked = request(&app, "member", Method::POST, &links, json!({"projectId": alpha}), StatusCode::OK)
            .await;
        assert_eq!(linked["links"][0]["projectId"], json!(alpha));
        assert_eq!(linked["links"][0]["name"], "Alpha");
        let version = linked["version"].clone();
        let again = request(&app, "member", Method::POST, &links, json!({"projectId": alpha}), StatusCode::OK)
            .await;
        assert_eq!(again["version"], version, "linking twice changes nothing");
        let linked = request(&app, "member", Method::POST, &links, json!({"collectionId": growth}), StatusCode::OK)
            .await;
        assert_eq!(linked["links"].as_array().unwrap().len(), 2);
        assert_eq!(linked["links"][1]["name"], "Growth");
        for invalid in [
            json!({}),
            json!({"projectId": alpha, "collectionId": growth}),
            json!({"projectId": archived}),
            json!({"projectId": foreign}),
            json!({"projectId": Uuid::new_v4()}),
            json!({"collectionId": old_collection}),
        ] {
            request(&app, "member", Method::POST, &links, invalid, StatusCode::BAD_REQUEST).await;
        }
        // An archived project leaves the links; removing a link is idempotent.
        sqlx::query(&format!("UPDATE {test_schema}.projects SET archived = true WHERE id = $1"))
            .bind(alpha)
            .execute(&test_pool)
            .await
            .unwrap();
        let hidden = request(&app, "colleague", Method::GET, &revenue_path, Value::Null, StatusCode::OK).await;
        assert_eq!(hidden["links"].as_array().unwrap().len(), 1);
        sqlx::query(&format!("UPDATE {test_schema}.projects SET archived = false WHERE id = $1"))
            .bind(alpha)
            .execute(&test_pool)
            .await
            .unwrap();
        let link_id = linked["links"][1]["id"].as_str().unwrap().to_owned();
        request(&app, "colleague", Method::DELETE, &format!("{links}/{link_id}"), Value::Null, StatusCode::FORBIDDEN)
            .await;
        let unlinked = request(&app, "member", Method::DELETE, &format!("{links}/{link_id}"), Value::Null, StatusCode::OK)
            .await;
        assert_eq!(unlinked["links"].as_array().unwrap().len(), 1);
        let again = request(&app, "member", Method::DELETE, &format!("{links}/{link_id}"), Value::Null, StatusCode::OK)
            .await;
        assert_eq!(again["version"], unlinked["version"]);

        // Edits: versions guard them; only an admin changes the owner.
        let edit = |goal: &Value, change: Value| {
            let mut body = json!({
                "version": goal["version"],
                "name": goal["name"],
                "unit": goal["unit"],
                "startValue": goal["startValue"],
                "targetValue": goal["targetValue"],
                "ownerMemberId": goal["ownerMemberId"],
                "archived": !goal["archivedAt"].is_null(),
            });
            for (key, value) in change.as_object().unwrap() {
                body[key] = value.clone();
            }
            body
        };
        let current = request(&app, "member", Method::GET, &revenue_path, Value::Null, StatusCode::OK).await;
        request(&app, "member", Method::PATCH, &revenue_path, edit(&current, json!({"version": 1})), StatusCode::CONFLICT)
            .await;
        request(&app, "colleague", Method::PATCH, &revenue_path, edit(&current, json!({"name": "Mine"})), StatusCode::FORBIDDEN)
            .await;
        request(&app, "member", Method::PATCH, &revenue_path, edit(&current, json!({"targetValue": 100.0})), StatusCode::BAD_REQUEST)
            .await;
        let current = request(&app, "member", Method::PATCH, &revenue_path, edit(&current, json!({"name": "Revenue 2027", "targetValue": 300})), StatusCode::OK)
            .await;
        assert_eq!(current["name"], "Revenue 2027");
        assert_eq!(current["currentValue"], 145.25, "re-targeting keeps the measurements");
        request(&app, "member", Method::PATCH, &revenue_path, edit(&current, json!({"ownerMemberId": colleague})), StatusCode::FORBIDDEN)
            .await;
        for owner in [json!(agent), json!(guest), json!(stranger), Value::Null] {
            request(&app, "admin", Method::PATCH, &revenue_path, edit(&current, json!({"ownerMemberId": owner})), StatusCode::BAD_REQUEST)
                .await;
        }
        let current = request(&app, "admin", Method::PATCH, &revenue_path, edit(&current, json!({"ownerMemberId": colleague})), StatusCode::OK)
            .await;
        assert_eq!(current["ownerMemberId"], json!(colleague));
        // The previous owner loses the goal; the new owner gains it.
        request(&app, "member", Method::POST, &updates, json!({"value": 150}), StatusCode::FORBIDDEN)
            .await;
        request(&app, "colleague", Method::POST, &updates, json!({"value": 150}), StatusCode::CREATED)
            .await;

        // Archive: the owner archives; no updates or links while archived; hidden from the list.
        let current = request(&app, "colleague", Method::GET, &revenue_path, Value::Null, StatusCode::OK).await;
        let current = request(&app, "colleague", Method::PATCH, &revenue_path, edit(&current, json!({"archived": true})), StatusCode::OK)
            .await;
        assert!(current["archivedAt"].is_string());
        request(&app, "colleague", Method::POST, &updates, json!({"value": 160}), StatusCode::CONFLICT)
            .await;
        request(&app, "colleague", Method::POST, &links, json!({"collectionId": growth}), StatusCode::CONFLICT)
            .await;
        let goals = request(&app, "member", Method::GET, &list, Value::Null, StatusCode::OK).await;
        assert_eq!(goals, json!([]));
        request(&app, "member", Method::GET, &revenue_path, Value::Null, StatusCode::OK).await;
        request(&app, "colleague", Method::PATCH, &revenue_path, edit(&current, json!({"archived": false})), StatusCode::OK)
            .await;

        // An owner who becomes a guest loses the goal at once.
        sqlx::query(&format!("UPDATE {test_schema}.members SET role = 'guest' WHERE id = $1"))
            .bind(colleague)
            .execute(&test_pool)
            .await
            .unwrap();
        request(&app, "colleague", Method::POST, &updates, json!({"value": 170}), StatusCode::NOT_FOUND)
            .await;
        sqlx::query(&format!("UPDATE {test_schema}.members SET role = 'member' WHERE id = $1"))
            .bind(colleague)
            .execute(&test_pool)
            .await
            .unwrap();

        // An owner who leaves the organization leaves the goal ownerless; an admin still manages it.
        let left = request(&app, "leaver", Method::POST, BASE, create("Left", "", 0.0, 10.0), StatusCode::CREATED)
            .await;
        request(&app, "leaver", Method::POST, &format!("{BASE}/{}/updates", id(&left)), json!({"value": 3}), StatusCode::CREATED)
            .await;
        let mut removal = test_pool.begin().await.unwrap();
        sqlx::query("SELECT set_config('taff.actor_id', 'admin', true)")
            .execute(&mut *removal)
            .await
            .unwrap();
        sqlx::query(&format!("DELETE FROM {test_schema}.members WHERE id = $1"))
            .bind(leaver)
            .execute(&mut *removal)
            .await
            .unwrap();
        removal.commit().await.unwrap();
        let left = request(&app, "admin", Method::GET, &format!("{BASE}/{}", id(&left)), Value::Null, StatusCode::OK)
            .await;
        assert_eq!(left["ownerMemberId"], Value::Null);
        assert_eq!(left["currentValue"], 3.0, "the measurements stay");
        let left_updates = request(&app, "admin", Method::GET, &format!("{BASE}/{}/updates", id(&left)), Value::Null, StatusCode::OK)
            .await;
        assert_eq!(left_updates[0]["memberId"], Value::Null);
        request(&app, "admin", Method::PATCH, &format!("{BASE}/{}", id(&left)), edit(&left, json!({"ownerMemberId": member})), StatusCode::OK)
            .await;

        // An admin who loses the role loses the authority over goals it does not own.
        request(&app, "demoted", Method::POST, &updates, json!({"value": 180}), StatusCode::CREATED)
            .await;
        sqlx::query(&format!(
            "UPDATE {test_schema}.members SET role = 'member' WHERE user_id = 'demoted'"
        ))
        .execute(&test_pool)
        .await
        .unwrap();
        request(&app, "demoted", Method::POST, &updates, json!({"value": 190}), StatusCode::FORBIDDEN)
            .await;
        request(&app, "demoted", Method::GET, &list, Value::Null, StatusCode::OK).await;

        // Malformed requests.
        request(&app, "admin", Method::GET, &format!("{BASE}/not-a-uuid"), Value::Null, StatusCode::BAD_REQUEST)
            .await;

        // A goal changes nothing outside its three tables.
        let audit: Vec<String> = sqlx::query_scalar(&format!(
            "SELECT DISTINCT action FROM {test_schema}.activity WHERE workspace_id=$1 ORDER BY action",
        ))
        .bind(workspace)
        .fetch_all(&test_pool)
        .await
        .unwrap();
        for action in [
            "goals.insert",
            "goals.update",
            "goal_links.insert",
            "goal_links.delete",
            "goal_updates.insert",
        ] {
            assert!(audit.iter().any(|item| item == action), "{action} audited");
        }
        assert!(
            audit.iter().all(|action| action.starts_with("goals.")
                || action.starts_with("goal_links.")
                || action.starts_with("goal_updates.")),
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
