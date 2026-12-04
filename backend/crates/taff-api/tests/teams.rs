// Spec docs/spec/work-structure.md WS-3 (plan 0005 W1): admins manage teams,
// their roster and their projects; anyone in the organization but a guest reads
// them; a team hides nothing and grants nothing.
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

const FIXTURE_SECRET: &str = "taff-teams-fixture-secret-not-for-production";
const ORIGIN: &str = "http://localhost:3000";
const BASE: &str = "/api/teams";

async fn request(
    app: &Router,
    user: &str,
    method: Method,
    path: &str,
    input: Value,
    status: StatusCode,
) -> Value {
    let token = format!("team-fixture-{user}");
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
async fn teams_are_managed_by_admins_and_read_by_members() {
    let Ok(database) = std::env::var("TEST_DATABASE_URL") else {
        assert!(
            std::env::var_os("TAFF_REQUIRE_SQL_PARITY").is_none(),
            "teams integration requires TEST_DATABASE_URL"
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
        "teams integration requires a loopback _test database"
    );
    let pool = PgPool::connect_with(options).await.unwrap();
    let schema = format!("teams_{}", Uuid::new_v4().simple());
    let [
        workspace,
        outside,
        alpha,
        beta,
        archived,
        foreign,
        admin,
        member,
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
        "teams",
        "team_members",
        "project_teams",
        "activity",
    ] {
        sqlx::query(&format!(
            "CREATE TABLE {table} (LIKE public.{table} INCLUDING ALL)"
        ))
        .execute(&mut *fixture)
        .await
        .unwrap();
    }
    // The keys the roster and the lead rely on, as in migration 0052.
    sqlx::raw_sql(
        "ALTER TABLE team_members ADD FOREIGN KEY (workspace_id, team_id)
           REFERENCES teams (workspace_id, id) ON DELETE CASCADE;
         ALTER TABLE team_members ADD FOREIGN KEY (workspace_id, member_id)
           REFERENCES members (workspace_id, id) ON DELETE CASCADE;
         ALTER TABLE project_teams ADD FOREIGN KEY (workspace_id, team_id)
           REFERENCES teams (workspace_id, id) ON DELETE CASCADE;
         ALTER TABLE teams ADD FOREIGN KEY (id, lead_member_id)
           REFERENCES team_members (team_id, member_id) ON DELETE SET NULL (lead_member_id);",
    )
    .execute(&mut *fixture)
    .await
    .unwrap();
    for table in ["teams", "team_members", "project_teams"] {
        sqlx::query(&format!(
            "CREATE TRIGGER {table}_audit_change AFTER INSERT OR UPDATE OR DELETE
             ON {table} FOR EACH ROW EXECUTE FUNCTION public.taff_audit_change()"
        ))
        .execute(&mut *fixture)
        .await
        .unwrap();
    }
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
         SELECT name,name,'team-fixture-' || name,now() + interval '1 hour'
         FROM unnest($1::text[]) AS users(name)",
    )
    .bind(people)
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query("INSERT INTO workspaces (id,name) VALUES ($1,'Teams'),($2,'Outside')")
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
         ($7,$2,'outsider','Outsider','person','admin')",
    )
    .bind(workspace)
    .bind(outside)
    .bind(admin)
    .bind(member)
    .bind(guest)
    .bind(agent)
    .bind(stranger)
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO projects (id,workspace_id,name,archived) VALUES
         ($1,$5,'Alpha',false),($2,$5,'Beta',false),($3,$5,'Old',true),($4,$6,'Foreign',false)",
    )
    .bind(alpha)
    .bind(beta)
    .bind(archived)
    .bind(foreign)
    .bind(workspace)
    .bind(outside)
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
        let create = |name: &str, lead: Option<Uuid>| {
            json!({"workspaceId": workspace, "name": name, "leadMemberId": lead})
        };

        // WS-3.1: only a human admin creates; the lead joins the team.
        for user in ["member", "guest"] {
            request(&app, user, Method::POST, BASE, create("Nope", None), StatusCode::FORBIDDEN)
                .await;
        }
        request(&app, "outsider", Method::POST, BASE, create("Nope", None), StatusCode::NOT_FOUND)
            .await;
        let team = request(
            &app,
            "admin",
            Method::POST,
            BASE,
            create("Platform", Some(member)),
            StatusCode::CREATED,
        )
        .await;
        assert_eq!(team["name"], "Platform");
        assert_eq!(team["leadMemberId"], json!(member));
        assert_eq!(team["memberIds"], json!([member]));
        assert_eq!(team["projectIds"], json!([]));
        assert_eq!(team["version"], 1);
        let id = team["id"].as_str().unwrap().to_owned();
        let path = format!("{BASE}/{id}");

        // Invalid names, a duplicate name, a lead who is an agent, a guest or a stranger.
        for invalid in [
            create(" ", None),
            create(&"x".repeat(81), None),
            create("Agent lead", Some(agent)),
            create("Guest lead", Some(guest)),
            create("Stranger lead", Some(stranger)),
        ] {
            request(&app, "admin", Method::POST, BASE, invalid, StatusCode::BAD_REQUEST).await;
        }
        request(&app, "admin", Method::POST, BASE, create("platform", None), StatusCode::CONFLICT)
            .await;

        // WS-3.2: members and agents' people read; a guest has no team directory.
        let teams = request(&app, "member", Method::GET, &list, Value::Null, StatusCode::OK).await;
        assert_eq!(teams.as_array().unwrap().len(), 1);
        request(&app, "member", Method::GET, &path, Value::Null, StatusCode::OK).await;
        request(&app, "guest", Method::GET, &list, Value::Null, StatusCode::FORBIDDEN).await;
        request(&app, "guest", Method::GET, &path, Value::Null, StatusCode::NOT_FOUND).await;
        request(&app, "outsider", Method::GET, &path, Value::Null, StatusCode::NOT_FOUND).await;
        request(
            &app,
            "outsider",
            Method::GET,
            &format!("{BASE}?workspaceId={outside}"),
            Value::Null,
            StatusCode::OK,
        )
        .await;

        // Roster: persons and agents of the organization; not guests, not strangers.
        let roster = |who: Uuid| format!("{path}/members/{who}");
        request(&app, "member", Method::PUT, &roster(agent), Value::Null, StatusCode::FORBIDDEN)
            .await;
        let team = request(&app, "admin", Method::PUT, &roster(agent), Value::Null, StatusCode::OK)
            .await;
        assert_eq!(team["memberIds"], json!([member, agent]));
        assert_eq!(team["version"], 2);
        let again =
            request(&app, "admin", Method::PUT, &roster(agent), Value::Null, StatusCode::OK).await;
        assert_eq!(again["version"], 2, "adding a member twice changes nothing");
        for invalid in [guest, stranger, Uuid::new_v4()] {
            request(&app, "admin", Method::PUT, &roster(invalid), Value::Null, StatusCode::BAD_REQUEST)
                .await;
        }

        // Projects: one team each; foreign and archived projects are refused.
        let project = |which: Uuid| format!("{path}/projects/{which}");
        request(&app, "member", Method::PUT, &project(alpha), Value::Null, StatusCode::FORBIDDEN)
            .await;
        let team = request(&app, "admin", Method::PUT, &project(alpha), Value::Null, StatusCode::OK)
            .await;
        assert_eq!(team["projectIds"], json!([alpha]));
        for invalid in [foreign, archived] {
            request(&app, "admin", Method::PUT, &project(invalid), Value::Null, StatusCode::BAD_REQUEST)
                .await;
        }
        let other = request(&app, "admin", Method::POST, BASE, create("Apps", None), StatusCode::CREATED)
            .await;
        let other_path = format!("{BASE}/{}", other["id"].as_str().unwrap());
        let moved = request(
            &app,
            "admin",
            Method::PUT,
            &format!("{other_path}/projects/{alpha}"),
            Value::Null,
            StatusCode::OK,
        )
        .await;
        assert_eq!(moved["projectIds"], json!([alpha]));
        let left = request(&app, "member", Method::GET, &path, Value::Null, StatusCode::OK).await;
        assert_eq!(left["projectIds"], json!([]), "a project belongs to one team");
        request(&app, "admin", Method::PUT, &project(beta), Value::Null, StatusCode::OK).await;
        let team = request(&app, "admin", Method::DELETE, &project(beta), Value::Null, StatusCode::OK)
            .await;
        assert_eq!(team["projectIds"], json!([]));

        // Edit: the lead must be a human member of the team; versions guard edits.
        let version = team["version"].as_i64().unwrap();
        let edit = |version: i64, lead: Option<Uuid>, archived: bool| {
            json!({"version": version, "name": "Platform", "leadMemberId": lead, "archived": archived})
        };
        request(&app, "member", Method::PATCH, &path, edit(version, None, false), StatusCode::FORBIDDEN)
            .await;
        request(&app, "admin", Method::PATCH, &path, edit(version - 1, None, false), StatusCode::CONFLICT)
            .await;
        request(&app, "admin", Method::PATCH, &path, edit(version, Some(agent), false), StatusCode::BAD_REQUEST)
            .await;
        request(&app, "admin", Method::PATCH, &path, edit(version, Some(admin), false), StatusCode::BAD_REQUEST)
            .await;
        let renamed = request(
            &app,
            "admin",
            Method::PATCH,
            &path,
            json!({"version": version, "name": " Core ", "leadMemberId": member, "archived": false}),
            StatusCode::OK,
        )
        .await;
        assert_eq!(renamed["name"], "Core");

        // A lead who leaves the team is no longer its lead.
        let team = request(&app, "admin", Method::DELETE, &roster(member), Value::Null, StatusCode::OK)
            .await;
        assert_eq!(team["leadMemberId"], Value::Null);
        assert_eq!(team["memberIds"], json!([agent]));

        // Archive: hidden from the list, no roster changes, restorable.
        let version = team["version"].as_i64().unwrap();
        let archived_team =
            request(&app, "admin", Method::PATCH, &path, edit(version, None, true), StatusCode::OK)
                .await;
        assert!(archived_team["archivedAt"].is_string());
        let teams = request(&app, "member", Method::GET, &list, Value::Null, StatusCode::OK).await;
        assert_eq!(teams.as_array().unwrap().len(), 1, "only Apps is active");
        request(&app, "admin", Method::PUT, &roster(member), Value::Null, StatusCode::CONFLICT).await;
        let version = archived_team["version"].as_i64().unwrap();
        let restored =
            request(&app, "admin", Method::PATCH, &path, edit(version, None, false), StatusCode::OK)
                .await;
        assert_eq!(restored["archivedAt"], Value::Null);

        // An admin who loses the role loses the authority.
        let demoted_path = format!("{BASE}?workspaceId={workspace}");
        request(&app, "demoted", Method::POST, BASE, create("Before", None), StatusCode::CREATED).await;
        sqlx::query(&format!(
            "UPDATE {test_schema}.members SET role = 'member' WHERE user_id = 'demoted'"
        ))
        .execute(&test_pool)
        .await
        .unwrap();
        request(&app, "demoted", Method::POST, BASE, create("After", None), StatusCode::FORBIDDEN)
            .await;
        request(&app, "demoted", Method::PUT, &roster(agent), Value::Null, StatusCode::FORBIDDEN).await;
        request(&app, "demoted", Method::GET, &demoted_path, Value::Null, StatusCode::OK).await;

        // Malformed requests.
        request(&app, "admin", Method::GET, &format!("{BASE}/not-a-uuid"), Value::Null, StatusCode::BAD_REQUEST)
            .await;
        request(&app, "admin", Method::POST, BASE, json!({"workspaceId": workspace, "name": "X", "extra": 1}), StatusCode::BAD_REQUEST)
            .await;

        // Team assignment changes no project authority: nothing outside the three tables was written.
        let audit: Vec<String> = sqlx::query_scalar(&format!(
            "SELECT DISTINCT action FROM {test_schema}.activity WHERE workspace_id=$1 ORDER BY action",
        ))
        .bind(workspace)
        .fetch_all(&test_pool)
        .await
        .unwrap();
        for action in [
            "teams.insert",
            "teams.update",
            "team_members.insert",
            "team_members.delete",
            "project_teams.insert",
            "project_teams.update",
            "project_teams.delete",
        ] {
            assert!(audit.iter().any(|item| item == action), "{action} audited");
        }
        assert!(
            audit.iter().all(|action| action.starts_with("teams.")
                || action.starts_with("team_members.")
                || action.starts_with("project_teams.")),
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
