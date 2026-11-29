// Spec docs/spec/architecture-tooling.md TT-9.12: only a system administrator
// receives the audit map; everyone else gets the same empty 404.
use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Request, StatusCode, header},
};
use base64::{Engine, engine::general_purpose::STANDARD};
use hmac::{Hmac, Mac};
use sha2::Sha256;
use sqlx::{PgPool, postgres::PgConnectOptions};
use taff_api::{AppState, audit_map::MAP, router};
use taff_db::Db;
use tower::ServiceExt;
use uuid::Uuid;

const FIXTURE_SECRET: &str = "taff-audit-map-fixture-secret-not-for-production";
const ORIGIN: &str = "http://localhost:3000";

fn cookie(token: &str, secret: &str) -> String {
    let mut signer = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).unwrap();
    signer.update(token.as_bytes());
    let signature = STANDARD.encode(signer.finalize().into_bytes());
    format!("better-auth.session_token={token}.{signature}")
}

async fn get(app: &Router, cookie: Option<String>) -> (StatusCode, String, Vec<u8>) {
    let mut request = Request::builder().uri("/api/admin/audit-map");
    if let Some(cookie) = cookie {
        request = request.header(header::COOKIE, cookie);
    }
    let response = app
        .clone()
        .oneshot(request.body(Body::empty()).unwrap())
        .await
        .unwrap();
    let status = response.status();
    let cache = response
        .headers()
        .get(header::CACHE_CONTROL)
        .map(|value| value.to_str().unwrap().to_owned())
        .unwrap_or_default();
    let body = to_bytes(response.into_body(), 1 << 20).await.unwrap();
    (status, cache, body.to_vec())
}

#[test]
fn the_compiled_map_is_the_generated_json() {
    let map: serde_json::Value = serde_json::from_slice(MAP).unwrap();
    assert_eq!(map["version"], 1);
    assert!(
        map["modules"]
            .as_array()
            .is_some_and(|modules| !modules.is_empty())
    );
}

#[tokio::test]
async fn only_a_system_administrator_receives_the_audit_map() {
    let Ok(database) = std::env::var("TEST_DATABASE_URL") else {
        assert!(
            std::env::var_os("TAFF_REQUIRE_SQL_PARITY").is_none(),
            "audit map integration requires TEST_DATABASE_URL"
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
        "audit map integration requires a loopback _test database"
    );
    let pool = PgPool::connect_with(options).await.unwrap();
    let schema = format!("audit_map_{}", Uuid::new_v4().simple());
    let mut fixture = pool.begin().await.unwrap();
    sqlx::raw_sql(&format!(
        "CREATE SCHEMA {schema}; SET LOCAL search_path TO {schema}"
    ))
    .execute(&mut *fixture)
    .await
    .unwrap();
    for table in ["users", "sessions"] {
        sqlx::query(&format!(
            "CREATE TABLE {table} (LIKE public.{table} INCLUDING DEFAULTS)"
        ))
        .execute(&mut *fixture)
        .await
        .unwrap();
    }
    sqlx::query(
        "INSERT INTO users (id,name,email,system_admin)
         VALUES ('root','Root','root@example.test',true),
                ('member','Member','member@example.test',false)",
    )
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO sessions (id,user_id,token,expires_at)
         SELECT name,name,'audit-map-' || name,now() + interval '1 hour'
         FROM unnest(ARRAY['root','member']) AS users(name)",
    )
    .execute(&mut *fixture)
    .await
    .unwrap();
    fixture.commit().await.unwrap();

    let mut scoped: url::Url = database.parse().unwrap();
    scoped
        .query_pairs_mut()
        .append_pair("options[search_path]", &schema);
    let result = tokio::spawn(async move {
        let app = router().with_state(
            AppState::new(
                Db::connect(scoped.as_str()).await.unwrap(),
                FIXTURE_SECRET.into(),
                &ORIGIN.parse().unwrap(),
            )
            .unwrap(),
        );
        let (status, cache, body) = get(&app, Some(cookie("audit-map-root", FIXTURE_SECRET))).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(cache, "private, no-store");
        assert_eq!(body, MAP);
        for denied in [
            Some(cookie("audit-map-member", FIXTURE_SECRET)),
            Some(cookie(
                "audit-map-root",
                "a-forged-secret-of-the-same-length!!",
            )),
            Some(cookie("audit-map-nobody", FIXTURE_SECRET)),
            None,
        ] {
            let (status, cache, body) = get(&app, denied).await;
            assert_eq!(status, StatusCode::NOT_FOUND);
            assert_eq!(cache, "private, no-store");
            assert!(body.is_empty());
        }
    })
    .await;
    sqlx::raw_sql(&format!("DROP SCHEMA {schema} CASCADE"))
        .execute(&pool)
        .await
        .unwrap();
    result.unwrap();
}
