// Spec docs/spec/planning-time.md PT-5 (plan 0005 T5): a phase's editors and
// a parent task's editors append hill points; whoever reads the project's
// timeline reads the hill, and a dot whose two latest points match is stale.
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

const FIXTURE_SECRET: &str = "taff-hill-fixture-secret-not-for-production";
const ORIGIN: &str = "http://localhost:3000";
const BASE: &str = "/api/hill-points";

async fn request(
    app: &Router,
    user: &str,
    method: Method,
    path: &str,
    input: Value,
    status: StatusCode,
) -> Value {
    let token = format!("hill-fixture-{user}");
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
async fn hill_points_keep_history_and_flag_a_dot_that_did_not_move() {
    let Ok(database) = std::env::var("TEST_DATABASE_URL") else {
        assert!(
            std::env::var_os("TAFF_REQUIRE_SQL_PARITY").is_none(),
            "hill integration requires TEST_DATABASE_URL"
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
        "hill integration requires a loopback _test database"
    );
    let pool = PgPool::connect_with(options).await.unwrap();
    let schema = format!("hill_{}", Uuid::new_v4().simple());
    let [
        workspace,
        outside,
        alpha,
        old_project,
        discovery,
        build,
        parent,
        child,
        loner,
        orphan,
        orphan_child,
        old_parent,
        old_child,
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
        "grants",
        "project_phases",
        "hill_points",
        "activity",
    ] {
        sqlx::query(&format!(
            "CREATE TABLE {table} (LIKE public.{table} INCLUDING ALL)"
        ))
        .execute(&mut *fixture)
        .await
        .unwrap();
    }
    // The keys and audit trigger migration 0060 relies on.
    sqlx::raw_sql(
        "ALTER TABLE tasks ADD UNIQUE (workspace_id, id);
         ALTER TABLE hill_points ADD FOREIGN KEY (project_phase_id)
           REFERENCES project_phases (id) ON DELETE CASCADE;
         ALTER TABLE hill_points ADD FOREIGN KEY (workspace_id, task_id)
           REFERENCES tasks (workspace_id, id) ON DELETE CASCADE;
         CREATE TRIGGER hill_points_audit_change AFTER INSERT OR UPDATE OR DELETE
           ON hill_points FOR EACH ROW EXECUTE FUNCTION public.taff_audit_change();",
    )
    .execute(&mut *fixture)
    .await
    .unwrap();
    let people = ["admin", "lead", "member", "guest", "outsider"];
    sqlx::query(
        "INSERT INTO users (id,name,email,tz)
         SELECT name, name, name || '@fixture.invalid', 'Asia/Tokyo' FROM unnest($1::text[]) AS users(name)",
    )
    .bind(people)
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO sessions (id,user_id,token,expires_at)
         SELECT name,name,'hill-fixture-' || name,now() + interval '1 hour'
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
        "INSERT INTO projects (id,workspace_id,name,archived,lead_id) VALUES
         ($1,$3,'Alpha',false,$4),($2,$3,'Old',true,$4)",
    )
    .bind(alpha)
    .bind(old_project)
    .bind(workspace)
    .bind(lead)
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO project_phases (id,workspace_id,project_id,name,position,start_date,end_date) VALUES
         ($1,$3,$4,'Discovery',0,DATE '2027-01-04',DATE '2027-01-15'),
         ($2,$3,$4,'Build',1,DATE '2027-01-18',DATE '2027-02-12')",
    )
    .bind(discovery)
    .bind(build)
    .bind(workspace)
    .bind(alpha)
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO tasks (id,workspace_id,project_id,parent_id,owner_id,number,title) VALUES
         ($1,$8,$9,NULL,$11,1,'Checkout'),
         ($2,$8,$9,$1,$11,2,'Payment form'),
         ($3,$8,$9,NULL,$11,3,'Loner'),
         ($4,$8,NULL,NULL,$11,4,'Orphan'),
         ($5,$8,NULL,$4,$11,5,'Orphan child'),
         ($6,$8,$10,NULL,$11,6,'Old parent'),
         ($7,$8,$10,$6,$11,7,'Old child')",
    )
    .bind(parent)
    .bind(child)
    .bind(loner)
    .bind(orphan)
    .bind(orphan_child)
    .bind(old_parent)
    .bind(old_child)
    .bind(workspace)
    .bind(alpha)
    .bind(old_project)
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
        let project = |id: Uuid| format!("{BASE}?projectId={id}");
        let phase = |id: Uuid, position: i32| json!({"phaseId": id, "position": position});
        let task = |id: Uuid, position: i32| json!({"taskId": id, "position": position});
        let sql = |statement: String| {
            let pool = test_pool.clone();
            async move { sqlx::query(&statement).execute(&pool).await.unwrap() }
        };
        let moves = |hill: &Value| -> Vec<(String, bool)> {
            hill["targets"]
                .as_array()
                .unwrap()
                .iter()
                .map(|target| (target["name"].as_str().unwrap().to_owned(), target["canMove"].as_bool().unwrap()))
                .collect()
        };
        let history = |target: &Value| -> Vec<i64> {
            target["history"].as_array().unwrap().iter().map(|point| point["position"].as_i64().unwrap()).collect()
        };

        // PT-5.2: whoever reads the timeline reads the hill: phases in order,
        // then parent tasks (a task with a live subtask) by number.
        let read = request(&app, "guest", Method::GET, &project(alpha), Value::Null, StatusCode::OK).await;
        let owned = |name: &str, can: bool| (name.to_owned(), can);
        assert_eq!(
            moves(&read),
            [owned("Discovery", false), owned("Build", false), owned("#1 Checkout", false)]
        );
        assert_eq!(read["targets"][0]["position"], Value::Null);
        assert_eq!(read["targets"][0]["stale"], false);
        let read = request(&app, "lead", Method::GET, &project(alpha), Value::Null, StatusCode::OK).await;
        assert_eq!(moves(&read), [owned("Discovery", true), owned("Build", true), owned("#1 Checkout", false)]);
        let read = request(&app, "member", Method::GET, &project(alpha), Value::Null, StatusCode::OK).await;
        assert_eq!(moves(&read), [owned("Discovery", false), owned("Build", false), owned("#1 Checkout", true)]);
        let read = request(&app, "admin", Method::GET, &project(alpha), Value::Null, StatusCode::OK).await;
        assert_eq!(moves(&read), [owned("Discovery", true), owned("Build", true), owned("#1 Checkout", true)]);
        request(&app, "outsider", Method::GET, &project(alpha), Value::Null, StatusCode::NOT_FOUND).await;

        // PT-5.1: a phase's editors move a phase; a parent task's editors move it.
        for user in ["member", "guest"] {
            request(&app, user, Method::POST, BASE, phase(discovery, 20), StatusCode::FORBIDDEN).await;
        }
        request(&app, "outsider", Method::POST, BASE, phase(discovery, 20), StatusCode::NOT_FOUND).await;
        request(&app, "lead", Method::POST, BASE, task(parent, 30), StatusCode::FORBIDDEN).await;
        let first = request(&app, "lead", Method::POST, BASE, phase(discovery, 20), StatusCode::CREATED).await;
        assert_eq!((first["position"].clone(), first["pointCount"].clone(), first["stale"].clone()), (json!(20), json!(1), json!(false)));
        assert_eq!(first["history"][0]["movedBy"], json!(lead));
        let moved = request(&app, "member", Method::POST, BASE, task(parent, 30), StatusCode::CREATED).await;
        assert_eq!((moved["kind"].clone(), moved["position"].clone()), (json!("task"), json!(30)));

        // Bad moves.
        for input in [
            phase(discovery, 101),
            phase(discovery, -1),
            json!({"phaseId": discovery, "taskId": parent, "position": 10}),
            json!({"position": 10}),
            json!({"phaseId": discovery, "position": 10, "note": "x"}),
            task(loner, 10),
            task(orphan, 10),
        ] {
            request(&app, "admin", Method::POST, BASE, input, StatusCode::BAD_REQUEST).await;
        }
        request(&app, "admin", Method::POST, BASE, task(Uuid::new_v4(), 10), StatusCode::NOT_FOUND).await;
        request(&app, "admin", Method::POST, BASE, phase(Uuid::new_v4(), 10), StatusCode::NOT_FOUND).await;
        request(&app, "member", Method::POST, BASE, task(old_parent, 10), StatusCode::CONFLICT).await;

        // A dot whose two latest points are the same is stale; one that moves is not.
        let again = request(&app, "lead", Method::POST, BASE, phase(discovery, 20), StatusCode::CREATED).await;
        assert_eq!((again["stale"].clone(), again["pointCount"].clone()), (json!(true), json!(2)));
        let on = request(&app, "admin", Method::POST, BASE, phase(discovery, 60), StatusCode::CREATED).await;
        assert_eq!((on["stale"].clone(), on["position"].clone()), (json!(false), json!(60)));
        assert_eq!(history(&on), [60, 20, 20]);

        // One target reads alone; a task with no subtask is not on a hill.
        let alone = request(&app, "guest", Method::GET, &format!("{BASE}?phaseId={discovery}"), Value::Null, StatusCode::OK).await;
        assert_eq!(history(&alone), [60, 20, 20]);
        let alone = request(&app, "guest", Method::GET, &format!("{BASE}?taskId={parent}"), Value::Null, StatusCode::OK).await;
        assert_eq!(history(&alone), [30]);
        request(&app, "guest", Method::GET, &format!("{BASE}?taskId={loner}"), Value::Null, StatusCode::BAD_REQUEST).await;
        request(&app, "outsider", Method::GET, &format!("{BASE}?phaseId={discovery}"), Value::Null, StatusCode::NOT_FOUND).await;
        request(&app, "guest", Method::GET, &format!("{BASE}?projectId={alpha}&phaseId={discovery}"), Value::Null, StatusCode::BAD_REQUEST)
            .await;
        request(&app, "guest", Method::GET, BASE, Value::Null, StatusCode::BAD_REQUEST).await;

        // The history shows the latest 20 and counts all.
        for position in 0..25 {
            request(&app, "lead", Method::POST, BASE, phase(build, position), StatusCode::CREATED).await;
        }
        let long = request(&app, "lead", Method::GET, &format!("{BASE}?phaseId={build}"), Value::Null, StatusCode::OK).await;
        assert_eq!((long["pointCount"].clone(), long["position"].clone()), (json!(25), json!(24)));
        assert_eq!(history(&long).len(), 20);
        assert_eq!(history(&long)[19], 5);

        // A parent whose last subtask is archived leaves the hill, and comes back.
        sql(format!("UPDATE {test_schema}.tasks SET archived_at = now() WHERE id = '{child}'")).await;
        let read = request(&app, "member", Method::GET, &project(alpha), Value::Null, StatusCode::OK).await;
        assert_eq!(read["targets"].as_array().unwrap().len(), 2);
        request(&app, "member", Method::POST, BASE, task(parent, 40), StatusCode::BAD_REQUEST).await;
        sql(format!("UPDATE {test_schema}.tasks SET archived_at = NULL WHERE id = '{child}'")).await;
        let back = request(&app, "member", Method::GET, &format!("{BASE}?taskId={parent}"), Value::Null, StatusCode::OK).await;
        assert_eq!(history(&back), [30]);

        // Authority is current.
        sql(format!("UPDATE {test_schema}.projects SET lead_id = NULL WHERE id = '{alpha}'")).await;
        request(&app, "lead", Method::POST, BASE, phase(discovery, 70), StatusCode::FORBIDDEN).await;
        sql(format!("UPDATE {test_schema}.members SET role = 'member' WHERE id = '{admin}'")).await;
        request(&app, "admin", Method::POST, BASE, phase(discovery, 70), StatusCode::FORBIDDEN).await;
        request(&app, "admin", Method::POST, BASE, task(parent, 70), StatusCode::FORBIDDEN).await;
        sql(format!("UPDATE {test_schema}.tasks SET owner_id = '{guest}' WHERE id = '{parent}'")).await;
        request(&app, "guest", Method::POST, BASE, task(parent, 70), StatusCode::FORBIDDEN).await;
        request(&app, "member", Method::POST, BASE, task(parent, 70), StatusCode::FORBIDDEN).await;

        // Deleting a phase takes its points with it.
        let mut gone = test_pool.begin().await.unwrap();
        let path = format!("SET LOCAL search_path TO {test_schema}, public");
        sqlx::query(&path).execute(&mut *gone).await.unwrap();
        sqlx::query("SELECT set_config('taff.actor_id','system:test-fixture',true)")
            .execute(&mut *gone)
            .await
            .unwrap();
        sqlx::query("DELETE FROM project_phases WHERE id = $1")
            .bind(build)
            .execute(&mut *gone)
            .await
            .unwrap();
        gone.commit().await.unwrap();
        let left: i64 = sqlx::query_scalar(&format!(
            "SELECT count(*) FROM {test_schema}.hill_points WHERE project_phase_id IS NULL AND task_id IS NULL
             OR project_phase_id = $1"
        ))
        .bind(build)
        .fetch_one(&test_pool)
        .await
        .unwrap();
        assert_eq!(left, 0);

        // Points are only appended: there is no route to change one.
        request(&app, "lead", Method::PATCH, BASE, phase(discovery, 1), StatusCode::METHOD_NOT_ALLOWED).await;
        request(&app, "lead", Method::DELETE, BASE, Value::Null, StatusCode::METHOD_NOT_ALLOWED).await;

        let audit: Vec<String> = sqlx::query_scalar(&format!(
            "SELECT DISTINCT action FROM {test_schema}.activity WHERE workspace_id=$1 ORDER BY action",
        ))
        .bind(workspace)
        .fetch_all(&test_pool)
        .await
        .unwrap();
        assert_eq!(audit, ["hill_points.delete", "hill_points.insert"]);
    })
    .await;
    sqlx::raw_sql(&format!("DROP SCHEMA {schema} CASCADE"))
        .execute(&pool)
        .await
        .unwrap();
    result.unwrap();
}
