// Spec docs/spec/planning-time.md PT-3 (plan 0005 T3): an admin or a member
// of the team plans its cycles; closing one carries unfinished tasks over.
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

const FIXTURE_SECRET: &str = "taff-cycles-fixture-secret-not-for-production";
const ORIGIN: &str = "http://localhost:3000";
const BASE: &str = "/api/cycles";

async fn request(
    app: &Router,
    user: &str,
    method: Method,
    path: &str,
    input: Value,
    status: StatusCode,
) -> Value {
    let token = format!("cycle-fixture-{user}");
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
async fn team_members_plan_cycles_and_carry_unfinished_work_over() {
    let Ok(database) = std::env::var("TEST_DATABASE_URL") else {
        assert!(
            std::env::var_os("TAFF_REQUIRE_SQL_PARITY").is_none(),
            "cycles integration requires TEST_DATABASE_URL"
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
        "cycles integration requires a loopback _test database"
    );
    let pool = PgPool::connect_with(options).await.unwrap();
    let schema = format!("cycles_{}", Uuid::new_v4().simple());
    let [
        workspace,
        outside,
        core,
        retired,
        alpha,
        other,
        mine,
        theirs,
        finished,
        stray,
        admin,
        lead,
        member,
        guest,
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
        "teams",
        "team_members",
        "project_teams",
        "cycles",
        "cycle_tasks",
        "activity",
    ] {
        sqlx::query(&format!(
            "CREATE TABLE {table} (LIKE public.{table} INCLUDING ALL)"
        ))
        .execute(&mut *fixture)
        .await
        .unwrap();
    }
    // The keys and triggers migration 0058 adds.
    sqlx::raw_sql(
        "ALTER TABLE cycle_tasks ADD FOREIGN KEY (workspace_id, cycle_id)
           REFERENCES cycles (workspace_id, id) ON DELETE CASCADE;
         ALTER TABLE cycle_tasks ADD FOREIGN KEY (workspace_id, task_id)
           REFERENCES tasks (workspace_id, id) ON DELETE CASCADE;
         CREATE TRIGGER cycles_audit_change AFTER INSERT OR UPDATE OR DELETE
           ON cycles FOR EACH ROW EXECUTE FUNCTION public.taff_audit_change();
         CREATE TRIGGER cycle_tasks_audit_change AFTER INSERT OR UPDATE OR DELETE
           ON cycle_tasks FOR EACH ROW EXECUTE FUNCTION public.taff_audit_change();",
    )
    .execute(&mut *fixture)
    .await
    .unwrap();
    let people = ["admin", "lead", "member", "guest", "outsider"];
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
         SELECT name,name,'cycle-fixture-' || name,now() + interval '1 hour'
         FROM unnest($1::text[]) AS users(name)",
    )
    .bind(people)
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO workspaces (id,name,time_zone) VALUES ($1,'Plans','UTC'),($2,'Outside','UTC')",
    )
    .bind(workspace)
    .bind(outside)
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO members (id,workspace_id,user_id,name,kind,role) VALUES
         ($3,$1,'admin','Admin','person','admin'),
         ($4,$1,'lead','Lead','person','member'),
         ($5,$1,'member','Member','person','member'),
         ($6,$1,'guest','Guest','person','guest'),
         (gen_random_uuid(),$2,'outsider','Outsider','person','admin')",
    )
    .bind(workspace)
    .bind(outside)
    .bind(admin)
    .bind(lead)
    .bind(member)
    .bind(guest)
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO teams (id,workspace_id,name,archived_at) VALUES
         ($1,$3,'Core',NULL),($2,$3,'Retired',now())",
    )
    .bind(core)
    .bind(retired)
    .bind(workspace)
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO team_members (workspace_id,team_id,member_id) VALUES ($1,$2,$3),($1,$2,$4)",
    )
    .bind(workspace)
    .bind(core)
    .bind(lead)
    .bind(guest)
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO projects (id,workspace_id,name,archived) VALUES ($1,$3,'Alpha',false),($2,$3,'Other',false)",
    )
    .bind(alpha)
    .bind(other)
    .bind(workspace)
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query("INSERT INTO project_teams (workspace_id,project_id,team_id) VALUES ($1,$2,$3)")
        .bind(workspace)
        .bind(alpha)
        .bind(core)
        .execute(&mut *fixture)
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO tasks (id,workspace_id,project_id,owner_id,number,title,status) VALUES
         ($1,$5,$6,$8,1,'Mine','todo'),($2,$5,$6,$9,2,'Theirs','in_progress'),
         ($3,$5,$6,$8,3,'Finished','done'),($4,$5,$7,$8,4,'Stray','todo')",
    )
    .bind(mine)
    .bind(theirs)
    .bind(finished)
    .bind(stray)
    .bind(workspace)
    .bind(alpha)
    .bind(other)
    .bind(lead)
    .bind(member)
    .execute(&mut *fixture)
    .await
    .unwrap();
    fixture.commit().await.unwrap();

    let mut scoped: url::Url = database.parse().unwrap();
    scoped
        .query_pairs_mut()
        .append_pair("options[search_path]", &format!("{schema},public"));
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
        let new = |team: Uuid, name: &str, start: &str, end: &str| {
            json!({"teamId": team, "name": name, "startDate": start, "endDate": end})
        };
        let list = |team: Uuid| format!("{BASE}?teamId={team}");
        let link = |cycle: &str, task: Uuid| format!("{BASE}/{cycle}/tasks/{task}");
        let id = |value: &Value| value["id"].as_str().unwrap().to_owned();

        // PT-3.1: an admin or a member of the team plans; nobody else.
        for user in ["member", "guest"] {
            request(&app, user, Method::POST, BASE, new(core, "Nope", "2027-01-04", "2027-01-15"), StatusCode::FORBIDDEN).await;
        }
        request(&app, "outsider", Method::POST, BASE, new(core, "Nope", "2027-01-04", "2027-01-15"), StatusCode::NOT_FOUND).await;
        request(&app, "admin", Method::POST, BASE, new(retired, "Nope", "2027-01-04", "2027-01-15"), StatusCode::CONFLICT).await;
        for input in [
            new(core, " ", "2027-01-04", "2027-01-15"),
            new(core, "Backwards", "2027-01-15", "2027-01-04"),
            new(core, "Too long", "2027-01-01", "2028-06-01"),
            json!({"teamId": core, "name": "Extra", "startDate": "2027-01-04", "endDate": "2027-01-05", "x": 1}),
        ] {
            request(&app, "lead", Method::POST, BASE, input, StatusCode::BAD_REQUEST).await;
        }
        let first = request(&app, "lead", Method::POST, BASE, new(core, " Cycle 1 ", "2027-01-04", "2027-01-15"), StatusCode::CREATED).await;
        assert_eq!(first["name"], "Cycle 1");
        assert_eq!(first["closedAt"], Value::Null);
        let c1 = id(&first);
        request(&app, "admin", Method::POST, BASE, new(core, "Overlap", "2027-01-15", "2027-01-20"), StatusCode::CONFLICT).await;
        let c2 = id(&request(&app, "admin", Method::POST, BASE, new(core, "Cycle 2", "2027-01-18", "2027-01-29"), StatusCode::CREATED).await);

        // PT-3.2: members read; guests and other organizations do not.
        let listed = request(&app, "member", Method::GET, &list(core), Value::Null, StatusCode::OK).await;
        assert_eq!(listed["canManage"], false);
        let names: Vec<&str> = listed["cycles"].as_array().unwrap().iter().map(|cycle| cycle["name"].as_str().unwrap()).collect();
        assert_eq!(names, ["Cycle 2", "Cycle 1"]);
        assert_eq!(request(&app, "lead", Method::GET, &list(core), Value::Null, StatusCode::OK).await["canManage"], true);
        request(&app, "guest", Method::GET, &list(core), Value::Null, StatusCode::FORBIDDEN).await;
        request(&app, "outsider", Method::GET, &list(core), Value::Null, StatusCode::NOT_FOUND).await;
        request(&app, "outsider", Method::GET, &format!("{BASE}/{c1}"), Value::Null, StatusCode::NOT_FOUND).await;

        // Tasks: only the team's projects, only tasks the planner may edit.
        let detail = request(&app, "lead", Method::GET, &format!("{BASE}/{c1}"), Value::Null, StatusCode::OK).await;
        let offered: Vec<&str> = detail["candidates"].as_array().unwrap().iter().map(|task| task["title"].as_str().unwrap()).collect();
        assert_eq!(offered, ["Mine"]);
        request(&app, "lead", Method::PUT, &link(&c1, theirs), Value::Null, StatusCode::FORBIDDEN).await;
        request(&app, "lead", Method::PUT, &link(&c1, stray), Value::Null, StatusCode::BAD_REQUEST).await;
        request(&app, "member", Method::PUT, &link(&c1, mine), Value::Null, StatusCode::FORBIDDEN).await;
        request(&app, "lead", Method::PUT, &link(&c1, mine), Value::Null, StatusCode::OK).await;
        let again = request(&app, "lead", Method::PUT, &link(&c1, mine), Value::Null, StatusCode::OK).await;
        assert_eq!(again["taskCount"], 1);
        for task in [theirs, finished] {
            request(&app, "admin", Method::PUT, &link(&c1, task), Value::Null, StatusCode::OK).await;
        }
        // A task is in one open cycle at a time.
        request(&app, "admin", Method::PUT, &link(&c2, mine), Value::Null, StatusCode::CONFLICT).await;
        let full = request(&app, "member", Method::GET, &format!("{BASE}/{c1}"), Value::Null, StatusCode::OK).await;
        assert_eq!(full["cycle"]["taskCount"], 3);
        assert_eq!(full["cycle"]["doneCount"], 1);
        assert_eq!(full["candidates"], json!([]));
        assert!(full["tasks"].as_array().unwrap().iter().all(|task| task["canEdit"] == false));

        // Edits check the version and the dates.
        let edited = request(&app, "lead", Method::PATCH, &format!("{BASE}/{c1}"), json!({"version": 1, "name": "Cycle one", "startDate": "2027-01-04", "endDate": "2027-01-14"}), StatusCode::OK).await;
        assert_eq!(edited["version"], 2);
        request(&app, "lead", Method::PATCH, &format!("{BASE}/{c1}"), json!({"version": 1, "name": "Stale", "startDate": "2027-01-04", "endDate": "2027-01-14"}), StatusCode::CONFLICT).await;

        // Close: all or nothing, unfinished tasks go to the next cycle.
        let close = |next: Option<&str>, version: i32| json!({"version": version, "nextCycleId": next});
        request(&app, "lead", Method::POST, &format!("{BASE}/{c1}/close"), close(None, 2), StatusCode::BAD_REQUEST).await;
        request(&app, "lead", Method::POST, &format!("{BASE}/{c1}/close"), close(Some(&c1), 2), StatusCode::BAD_REQUEST).await;
        // The lead may not move the member's task, so nothing moves.
        request(&app, "lead", Method::POST, &format!("{BASE}/{c1}/close"), close(Some(&c2), 2), StatusCode::FORBIDDEN).await;
        assert_eq!(request(&app, "admin", Method::GET, &format!("{BASE}/{c2}"), Value::Null, StatusCode::OK).await["cycle"]["taskCount"], 0);
        let closed = request(&app, "admin", Method::POST, &format!("{BASE}/{c1}/close"), close(Some(&c2), 2), StatusCode::OK).await;
        assert!(closed["closedAt"].is_string());
        assert_eq!(closed["carriedToId"], json!(c2));
        // A retry changes nothing; another target conflicts.
        request(&app, "admin", Method::POST, &format!("{BASE}/{c1}/close"), close(Some(&c2), 2), StatusCode::OK).await;
        let next = request(&app, "admin", Method::GET, &format!("{BASE}/{c2}"), Value::Null, StatusCode::OK).await;
        let moved: Vec<&str> = next["tasks"].as_array().unwrap().iter().map(|task| task["title"].as_str().unwrap()).collect();
        assert_eq!(moved, ["Mine", "Theirs"]);
        let history = request(&app, "admin", Method::GET, &format!("{BASE}/{c1}"), Value::Null, StatusCode::OK).await;
        assert_eq!(history["cycle"]["taskCount"], 3);
        assert_eq!(history["canManage"], false);
        // History stays: a closed cycle takes no change.
        request(&app, "admin", Method::DELETE, &link(&c1, mine), Value::Null, StatusCode::CONFLICT).await;
        request(&app, "admin", Method::PUT, &link(&c1, stray), Value::Null, StatusCode::CONFLICT).await;
        request(&app, "admin", Method::PATCH, &format!("{BASE}/{c1}"), json!({"version": 3, "name": "Late", "startDate": "2027-01-04", "endDate": "2027-01-14"}), StatusCode::CONFLICT).await;
        // Removing from an open cycle is idempotent.
        request(&app, "lead", Method::DELETE, &link(&c2, mine), Value::Null, StatusCode::OK).await;
        let after = request(&app, "lead", Method::DELETE, &link(&c2, mine), Value::Null, StatusCode::OK).await;
        assert_eq!(after["taskCount"], 1);

        // A member who leaves the team stops planning at once.
        sqlx::query(&format!("DELETE FROM {test_schema}.team_members WHERE member_id = $1"))
            .bind(lead)
            .execute(&test_pool)
            .await
            .unwrap();
        request(&app, "lead", Method::PUT, &link(&c2, mine), Value::Null, StatusCode::FORBIDDEN).await;
        assert_eq!(request(&app, "lead", Method::GET, &list(core), Value::Null, StatusCode::OK).await["canManage"], false);

        // Every write is audited.
        let audited: Vec<String> = sqlx::query_scalar(&format!(
            "SELECT action FROM {test_schema}.activity WHERE action LIKE 'cycle%' ORDER BY created_at, action"
        ))
        .fetch_all(&test_pool)
        .await
        .unwrap();
        assert!(audited.contains(&"cycles.insert".to_owned()));
        assert!(audited.contains(&"cycles.update".to_owned()));
        assert!(audited.contains(&"cycle_tasks.insert".to_owned()));
        assert!(audited.contains(&"cycle_tasks.delete".to_owned()));
    })
    .await;
    sqlx::raw_sql(&format!("DROP SCHEMA {schema} CASCADE"))
        .execute(&pool)
        .await
        .unwrap();
    result.unwrap();
}
