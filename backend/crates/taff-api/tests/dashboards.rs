// Spec docs/spec/projects.md PR-DB (plan 0006 G5): private and shared
// dashboards, edit rights, and figures read with the viewer's own access.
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

const FIXTURE_SECRET: &str = "taff-dashboards-fixture-secret-not-for-production";
const ORIGIN: &str = "http://localhost:3000";
const BASE: &str = "/api/dashboards";

async fn request(
    app: &Router,
    user: &str,
    method: Method,
    path: &str,
    input: Value,
    status: StatusCode,
) -> Value {
    let token = format!("dashboard-fixture-{user}");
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

#[tokio::test]
async fn dashboards_respect_sharing_and_the_viewers_access() {
    let Ok(database) = std::env::var("TEST_DATABASE_URL") else {
        assert!(
            std::env::var_os("TAFF_REQUIRE_SQL_PARITY").is_none(),
            "dashboards integration requires TEST_DATABASE_URL"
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
        "dashboards integration requires a loopback _test database"
    );
    let pool = PgPool::connect_with(options).await.unwrap();
    let schema = format!("dashboards_{}", Uuid::new_v4().simple());
    let [workspace, outside, alpha, beta, foreign, owner] = std::array::from_fn(|_| Uuid::new_v4());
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
        "task_plans",
        "grants",
        "milestones",
        "task_dependencies",
        "project_payments",
        "project_budgets",
        "runs",
        "time_entries",
        "member_rates",
        "activity",
        "dashboards",
    ] {
        sqlx::query(&format!(
            "CREATE TABLE {table} (LIKE public.{table} INCLUDING ALL)"
        ))
        .execute(&mut *fixture)
        .await
        .unwrap();
    }
    sqlx::query(
        "CREATE TRIGGER dashboards_audit_change AFTER INSERT OR UPDATE OR DELETE
         ON dashboards FOR EACH ROW EXECUTE FUNCTION public.taff_audit_change()",
    )
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO users (id,name,email,tz)
         SELECT name, name, name || '@fixture.invalid', 'UTC'
         FROM unnest(ARRAY['admin','owner','member','guest','outsider']) AS users(name)",
    )
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO sessions (id,user_id,token,expires_at)
         SELECT name,name,'dashboard-fixture-' || name,now() + interval '1 hour'
         FROM unnest(ARRAY['admin','owner','member','guest','outsider']) AS users(name)",
    )
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query("INSERT INTO workspaces (id,name) VALUES ($1,'Dashboards'),($2,'Outside')")
        .bind(workspace)
        .bind(outside)
        .execute(&mut *fixture)
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO members (id,workspace_id,user_id,name,kind,role) VALUES
         (gen_random_uuid(),$1,'admin','Admin','person','admin'),
         ($3,$1,'owner','Owner','person','member'),
         (gen_random_uuid(),$1,'member','Member','person','member'),
         (gen_random_uuid(),$1,'guest','Guest','person','guest'),
         (gen_random_uuid(),$2,'outsider','Outsider','person','admin')",
    )
    .bind(workspace)
    .bind(outside)
    .bind(owner)
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO projects (id,workspace_id,name) VALUES ($1,$4,'Alpha'),($2,$4,'Beta'),($3,$5,'Foreign')",
    )
    .bind(alpha)
    .bind(beta)
    .bind(foreign)
    .bind(workspace)
    .bind(outside)
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO tasks (workspace_id,number,title,owner_id,project_id,status) VALUES
         ($1,1,'One',$2,$3,'todo'),($1,2,'Two',$2,$3,'todo'),($1,3,'Three',$2,$3,'done')",
    )
    .bind(workspace)
    .bind(owner)
    .bind(alpha)
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO milestones (workspace_id,project_id,name,date)
         VALUES ($1,$2,'Launch',current_date + 10),($1,$2,'Past',current_date - 10)",
    )
    .bind(workspace)
    .bind(alpha)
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
        let input = |name: &str, widgets: Value, projects: Value| {
            json!({"workspaceId": workspace, "name": name, "shared": false, "widgets": widgets, "projectIds": projects})
        };

        // A member saves a private dashboard; a guest and outsiders cannot.
        let mine = request(&app, "owner", Method::POST, BASE,
            input(" Delivery ", json!(["status", "budget", "risk", "milestones"]), json!([alpha])), StatusCode::CREATED).await;
        assert_eq!(mine["name"], "Delivery");
        assert_eq!(mine["ownerId"], json!(owner));
        request(&app, "guest", Method::POST, BASE, input("Guest", json!(["status"]), json!([])), StatusCode::FORBIDDEN).await;
        request(&app, "outsider", Method::GET, &list, Value::Null, StatusCode::NOT_FOUND).await;
        for invalid in [
            input(" ", json!(["status"]), json!([])),
            input("No widgets", json!([]), json!([])),
            input("Twice", json!(["status", "status"]), json!([])),
            input("Foreign project", json!(["status"]), json!([foreign])),
            input("Unknown widget", json!(["workload"]), json!([])),
        ] {
            request(&app, "owner", Method::POST, BASE, invalid, StatusCode::BAD_REQUEST).await;
        }

        // Private: only the owner sees it.
        let data_path = format!("{BASE}/{}/data", mine["id"].as_str().unwrap());
        assert_eq!(request(&app, "member", Method::GET, &list, Value::Null, StatusCode::OK).await, json!([]));
        request(&app, "member", Method::GET, &data_path, Value::Null, StatusCode::NOT_FOUND).await;
        let data = request(&app, "owner", Method::GET, &data_path, Value::Null, StatusCode::OK).await;
        assert_eq!(data["hidden"], 0);
        let row = &data["projects"][0];
        assert_eq!(row["name"], "Alpha");
        assert_eq!(row["tasks"], json!({"done": 1, "todo": 2}));
        assert!(row["risk"]["level"].as_str().is_some());
        assert_eq!(row["nextMilestone"]["name"], "Launch");
        assert!(row["finance"].is_object(), "members read finance today");

        // Shared: everyone sees it; a guest sees no finance; only the owner or an admin edits.
        let path = format!("{BASE}/{}", mine["id"].as_str().unwrap());
        let edit = json!({"name": "Delivery", "shared": true, "widgets": ["status", "budget"], "projectIds": []});
        request(&app, "member", Method::PATCH, &path, edit.clone(), StatusCode::NOT_FOUND).await;
        let shared = request(&app, "owner", Method::PATCH, &path, edit.clone(), StatusCode::OK).await;
        assert_eq!(shared["shared"], true);
        assert_eq!(request(&app, "member", Method::GET, &list, Value::Null, StatusCode::OK).await.as_array().unwrap().len(), 1);
        let all = request(&app, "guest", Method::GET, &data_path, Value::Null, StatusCode::OK).await;
        assert_eq!(all["projects"].as_array().unwrap().len(), 2, "no projects chosen means every readable one");
        assert!(all["projects"].as_array().unwrap().iter().all(|row| row["finance"].is_null()));
        assert!(all["projects"][0]["risk"].is_null(), "risk was not chosen");
        request(&app, "member", Method::PATCH, &path, edit.clone(), StatusCode::FORBIDDEN).await;
        request(&app, "member", Method::DELETE, &path, Value::Null, StatusCode::FORBIDDEN).await;
        request(&app, "admin", Method::PATCH, &path, json!({"name": "Renamed", "shared": true, "widgets": ["status"], "projectIds": [beta]}), StatusCode::OK).await;
        request(&app, "admin", Method::DELETE, &path, Value::Null, StatusCode::NO_CONTENT).await;
        request(&app, "owner", Method::GET, &data_path, Value::Null, StatusCode::NOT_FOUND).await;

        let audit: Vec<String> = sqlx::query_scalar(&format!(
            "SELECT action FROM {test_schema}.activity WHERE workspace_id=$1 ORDER BY action",
        ))
        .bind(workspace)
        .fetch_all(&test_pool)
        .await
        .unwrap();
        for action in ["dashboards.insert", "dashboards.update", "dashboards.delete"] {
            assert!(audit.iter().any(|item| item == action), "{action} audited");
        }
    })
    .await;
    sqlx::raw_sql(&format!("DROP SCHEMA {schema} CASCADE"))
        .execute(&pool)
        .await
        .unwrap();
    result.unwrap();
}
