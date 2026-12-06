// Spec docs/spec/workspaces.md WS-TZ: an organization's time zone. Anyone in
// the organization but a guest reads it; a human admin sets it, and every
// change is audited.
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

const FIXTURE_SECRET: &str = "taff-org-settings-fixture-secret-not-for-production";
const ORIGIN: &str = "http://localhost:3000";
const BASE: &str = "/api/organization-settings";

async fn request(
    app: &Router,
    user: &str,
    method: Method,
    path: &str,
    input: Value,
    status: StatusCode,
) -> Value {
    let token = format!("org-fixture-{user}");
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
async fn organization_time_zone_is_read_by_members_and_set_by_admins() {
    let Ok(database) = std::env::var("TEST_DATABASE_URL") else {
        assert!(
            std::env::var_os("TAFF_REQUIRE_SQL_PARITY").is_none(),
            "organization settings integration requires TEST_DATABASE_URL"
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
        "organization settings integration requires a loopback _test database"
    );
    let pool = PgPool::connect_with(options).await.unwrap();
    let schema = format!("org_settings_{}", Uuid::new_v4().simple());
    let [workspace, outside, archived] = std::array::from_fn(|_| Uuid::new_v4());
    let mut fixture = pool.begin().await.unwrap();
    sqlx::raw_sql(&format!(
        "CREATE SCHEMA {schema}; SET LOCAL search_path TO {schema}"
    ))
    .execute(&mut *fixture)
    .await
    .unwrap();
    for table in ["users", "sessions", "workspaces", "members", "activity"] {
        sqlx::query(&format!(
            "CREATE TABLE {table} (LIKE public.{table} INCLUDING ALL)"
        ))
        .execute(&mut *fixture)
        .await
        .unwrap();
    }
    sqlx::raw_sql(
        "CREATE TRIGGER workspaces_audit AFTER INSERT OR UPDATE OR DELETE ON workspaces
         FOR EACH ROW EXECUTE FUNCTION public.taff_audit_change();
         SELECT set_config('taff.actor_id', 'system:fixture', true);",
    )
    .execute(&mut *fixture)
    .await
    .unwrap();
    let people = ["admin", "demoted", "member", "guest", "outsider"];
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
         SELECT name,name,'org-fixture-' || name,now() + interval '1 hour'
         FROM unnest($1::text[]) AS users(name)",
    )
    .bind(people)
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO workspaces (id,name,archived_at) VALUES
         ($1,'Org',NULL),($2,'Outside',NULL),($3,'Archived',now())",
    )
    .bind(workspace)
    .bind(outside)
    .bind(archived)
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO members (workspace_id,user_id,name,kind,role) VALUES
         ($1,'admin','Admin','person','admin'),
         ($1,'demoted','Demoted','person','admin'),
         ($1,'member','Member','person','member'),
         ($1,'guest','Guest','person','guest'),
         ($1,NULL,'Agent','agent','member'),
         ($2,'outsider','Outsider','person','admin'),
         ($3,'admin','Admin','person','admin')",
    )
    .bind(workspace)
    .bind(outside)
    .bind(archived)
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
        let path = format!("{BASE}/{workspace}");
        let zone = |name: &str| json!({ "timeZone": name });

        // A new organization starts in UTC; members and admins read it, a guest does not.
        for user in ["admin", "member"] {
            let settings =
                request(&app, user, Method::GET, &path, Value::Null, StatusCode::OK).await;
            assert_eq!(
                settings,
                json!({ "workspaceId": workspace, "timeZone": "UTC" })
            );
        }
        request(
            &app,
            "guest",
            Method::GET,
            &path,
            Value::Null,
            StatusCode::FORBIDDEN,
        )
        .await;
        request(
            &app,
            "outsider",
            Method::GET,
            &path,
            Value::Null,
            StatusCode::NOT_FOUND,
        )
        .await;

        // Only a human admin writes; the lowest role that reads it cannot.
        for user in ["member", "guest"] {
            request(
                &app,
                user,
                Method::PATCH,
                &path,
                zone("Asia/Hong_Kong"),
                StatusCode::FORBIDDEN,
            )
            .await;
        }
        request(
            &app,
            "outsider",
            Method::PATCH,
            &path,
            zone("Asia/Hong_Kong"),
            StatusCode::NOT_FOUND,
        )
        .await;
        let archived_path = format!("{BASE}/{archived}");
        request(
            &app,
            "admin",
            Method::PATCH,
            &archived_path,
            zone("Asia/Hong_Kong"),
            StatusCode::NOT_FOUND,
        )
        .await;

        // IANA names only, matched ignoring case and stored in canonical spelling.
        for bad in [
            zone("+08:00"),
            zone("Mars/Olympus"),
            zone(""),
            json!({ "timeZone": "UTC", "extra": 1 }),
            json!({}),
        ] {
            request(
                &app,
                "admin",
                Method::PATCH,
                &path,
                bad,
                StatusCode::BAD_REQUEST,
            )
            .await;
        }
        let saved = request(
            &app,
            "admin",
            Method::PATCH,
            &path,
            zone("asia/hong_kong"),
            StatusCode::OK,
        )
        .await;
        assert_eq!(
            saved,
            json!({ "workspaceId": workspace, "timeZone": "Asia/Hong_Kong" })
        );
        let read = request(
            &app,
            "member",
            Method::GET,
            &path,
            Value::Null,
            StatusCode::OK,
        )
        .await;
        assert_eq!(read["timeZone"], "Asia/Hong_Kong");
        let stored: String = sqlx::query_scalar(&format!(
            "SELECT time_zone FROM {test_schema}.workspaces WHERE id = $1"
        ))
        .bind(workspace)
        .fetch_one(&test_pool)
        .await
        .unwrap();
        assert_eq!(stored, "Asia/Hong_Kong");
        // The outside organization is untouched.
        let untouched: String = sqlx::query_scalar(&format!(
            "SELECT time_zone FROM {test_schema}.workspaces WHERE id = $1"
        ))
        .bind(outside)
        .fetch_one(&test_pool)
        .await
        .unwrap();
        assert_eq!(untouched, "UTC");

        // An admin who loses the role loses the write at once, keeps the read.
        request(
            &app,
            "demoted",
            Method::PATCH,
            &path,
            zone("Europe/London"),
            StatusCode::OK,
        )
        .await;
        sqlx::query(&format!(
            "UPDATE {test_schema}.members SET role = 'member' WHERE user_id = 'demoted'"
        ))
        .execute(&test_pool)
        .await
        .unwrap();
        request(
            &app,
            "demoted",
            Method::PATCH,
            &path,
            zone("Asia/Tokyo"),
            StatusCode::FORBIDDEN,
        )
        .await;
        let read = request(
            &app,
            "demoted",
            Method::GET,
            &path,
            Value::Null,
            StatusCode::OK,
        )
        .await;
        assert_eq!(read["timeZone"], "Europe/London");

        // Every change is in the organization's audit trail, with its actor.
        let audit: Vec<(String, Option<String>)> = sqlx::query_as(&format!(
            "SELECT action, actor_id FROM {test_schema}.activity
             WHERE workspace_id = $1 AND action = 'workspaces.update' ORDER BY created_at"
        ))
        .bind(workspace)
        .fetch_all(&test_pool)
        .await
        .unwrap();
        let actors: Vec<_> = audit.iter().map(|(_, actor)| actor.as_deref()).collect();
        assert_eq!(actors, [Some("admin"), Some("demoted")], "{audit:?}");
    })
    .await;
    sqlx::raw_sql(&format!("DROP SCHEMA {schema} CASCADE"))
        .execute(&pool)
        .await
        .unwrap();
    result.unwrap();
}
