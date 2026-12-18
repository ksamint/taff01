// Spec docs/spec/planning-time.md PT-1 (plan 0005 T1): the project's lead or
// an admin saves the Gantt; whoever reads the project's timeline compares a
// baseline with the live plan.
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

const FIXTURE_SECRET: &str = "taff-baselines-fixture-secret-not-for-production";
const ORIGIN: &str = "http://localhost:3000";
const BASE: &str = "/api/baselines";

async fn request(
    app: &Router,
    user: &str,
    method: Method,
    path: &str,
    input: Value,
    status: StatusCode,
) -> Value {
    let token = format!("baseline-fixture-{user}");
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
async fn baselines_keep_the_gantt_and_compare_it_with_the_live_plan() {
    let Ok(database) = std::env::var("TEST_DATABASE_URL") else {
        assert!(
            std::env::var_os("TAFF_REQUIRE_SQL_PARITY").is_none(),
            "baselines integration requires TEST_DATABASE_URL"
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
        "baselines integration requires a loopback _test database"
    );
    let pool = PgPool::connect_with(options).await.unwrap();
    let schema = format!("baselines_{}", Uuid::new_v4().simple());
    let [
        workspace,
        outside,
        alpha,
        old_project,
        foreign_project,
        design,
        build,
        loose,
        launch,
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
        "task_plans",
        "grants",
        "milestones",
        "task_dependencies",
        "plan_baselines",
        "plan_baseline_items",
        "activity",
    ] {
        sqlx::query(&format!(
            "CREATE TABLE {table} (LIKE public.{table} INCLUDING ALL)"
        ))
        .execute(&mut *fixture)
        .await
        .unwrap();
    }
    // The keys migration 0057 relies on.
    sqlx::raw_sql(
        "ALTER TABLE plan_baselines ADD FOREIGN KEY (workspace_id, project_id)
           REFERENCES projects (workspace_id, id) ON DELETE CASCADE;
         ALTER TABLE plan_baseline_items ADD FOREIGN KEY (workspace_id, baseline_id)
           REFERENCES plan_baselines (workspace_id, id) ON DELETE CASCADE;
         CREATE TRIGGER plan_baselines_audit_change AFTER INSERT OR UPDATE OR DELETE
           ON plan_baselines FOR EACH ROW EXECUTE FUNCTION public.taff_audit_change();",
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
         SELECT name,name,'baseline-fixture-' || name,now() + interval '1 hour'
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
         ($1,$4,'Alpha',false,$6),($2,$4,'Old',true,$6),($3,$5,'Foreign',false,NULL)",
    )
    .bind(alpha)
    .bind(old_project)
    .bind(foreign_project)
    .bind(workspace)
    .bind(outside)
    .bind(lead)
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO tasks (id,workspace_id,project_id,owner_id,number,title) VALUES
         ($1,$4,$5,$6,1,'Design'),($2,$4,$5,$6,2,'Build'),($3,$4,$5,$6,3,'Loose ends')",
    )
    .bind(design)
    .bind(build)
    .bind(loose)
    .bind(workspace)
    .bind(alpha)
    .bind(member)
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO task_plans (id,workspace_id,start_date,duration_days) VALUES
         ($1,$3,DATE '2027-01-04',5),($2,$3,DATE '2027-01-11',3)",
    )
    .bind(design)
    .bind(build)
    .bind(workspace)
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO milestones (id,workspace_id,project_id,name,date)
         VALUES ($1,$2,$3,'Launch',DATE '2027-01-15')",
    )
    .bind(launch)
    .bind(workspace)
    .bind(alpha)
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
        let save = |project: Uuid, name: &str| json!({"projectId": project, "name": name});
        let list = |project: Uuid| format!("{BASE}?projectId={project}");
        let sql = |statement: String| {
            let pool = test_pool.clone();
            async move { sqlx::query(&statement).execute(&pool).await.unwrap() }
        };
        let item = |comparison: &Value, source: Uuid| -> Value {
            comparison["items"]
                .as_array()
                .unwrap()
                .iter()
                .find(|item| item["sourceId"] == json!(source))
                .cloned()
                .unwrap_or_else(|| panic!("{source} in {comparison}"))
        };

        // PT-1.1: the project's lead or an admin saves; nobody else.
        for user in ["member", "guest"] {
            request(&app, user, Method::POST, BASE, save(alpha, "Nope"), StatusCode::FORBIDDEN)
                .await;
        }
        request(&app, "outsider", Method::POST, BASE, save(alpha, "Nope"), StatusCode::NOT_FOUND)
            .await;
        request(&app, "admin", Method::POST, BASE, save(foreign_project, "Nope"), StatusCode::NOT_FOUND)
            .await;
        request(&app, "admin", Method::POST, BASE, save(old_project, "Nope"), StatusCode::CONFLICT)
            .await;
        for name in ["  ", &"x".repeat(81)] {
            request(&app, "lead", Method::POST, BASE, save(alpha, name), StatusCode::BAD_REQUEST)
                .await;
        }
        let kickoff = request(&app, "lead", Method::POST, BASE, save(alpha, " Kick-off "), StatusCode::CREATED)
            .await;
        assert_eq!(kickoff["name"], "Kick-off");
        assert_eq!(kickoff["timeZone"], "UTC");
        assert_eq!(kickoff["createdBy"], json!(lead));
        assert_eq!(kickoff["itemCount"], 4);
        let approved = request(&app, "admin", Method::POST, BASE, save(alpha, "Approved"), StatusCode::CREATED)
            .await;

        // Whoever reads the timeline reads the baselines, newest first.
        let read = request(&app, "guest", Method::GET, &list(alpha), Value::Null, StatusCode::OK).await;
        assert_eq!(read["canSave"], false);
        let names: Vec<&str> = read["baselines"].as_array().unwrap().iter().map(|b| b["name"].as_str().unwrap()).collect();
        assert_eq!(names, ["Approved", "Kick-off"]);
        let read = request(&app, "lead", Method::GET, &list(alpha), Value::Null, StatusCode::OK).await;
        assert_eq!(read["canSave"], true);
        let read = request(&app, "lead", Method::GET, &list(old_project), Value::Null, StatusCode::OK).await;
        assert_eq!(read["canSave"], false);
        request(&app, "outsider", Method::GET, &list(alpha), Value::Null, StatusCode::NOT_FOUND).await;
        request(&app, "outsider", Method::GET, &format!("{BASE}/{}", id(&kickoff)), Value::Null, StatusCode::NOT_FOUND)
            .await;

        // Straight after saving nothing has moved; a task with no dates is unscheduled.
        let fresh = request(&app, "guest", Method::GET, &format!("{BASE}/{}", id(&kickoff)), Value::Null, StatusCode::OK)
            .await;
        assert_eq!(fresh["summary"], json!({"moved": 0, "added": 0, "removed": 0, "unscheduled": 1, "finishVarianceDays": 0}));
        let first = item(&fresh, design);
        assert_eq!(first["change"], "unchanged");
        assert_eq!(first["baselineStart"], "2027-01-04");
        assert_eq!(first["baselineFinish"], "2027-01-08");
        let milestone = item(&fresh, launch);
        assert_eq!(milestone["kind"], "milestone");
        assert_eq!(milestone["baselineStart"], "2027-01-15");
        assert_eq!(milestone["baselineFinish"], "2027-01-15");
        assert_eq!(item(&fresh, loose)["change"], "unscheduled");

        // The plan moves: a task slips, one is dropped, one is scheduled, one is added.
        let added = Uuid::new_v4();
        sql(format!("UPDATE {test_schema}.task_plans SET start_date = DATE '2027-01-06' WHERE id = '{design}'")).await;
        sql(format!("UPDATE {test_schema}.tasks SET archived_at = now(), title = 'Build (dropped)' WHERE id = '{build}'")).await;
        sql(format!("INSERT INTO {test_schema}.task_plans (id,workspace_id,start_date,duration_days) VALUES ('{loose}','{workspace}',DATE '2027-01-18',2)")).await;
        sql(format!("INSERT INTO {test_schema}.tasks (id,workspace_id,project_id,owner_id,number,title) VALUES ('{added}','{workspace}','{alpha}','{member}',4,'Polish')")).await;
        sql(format!("INSERT INTO {test_schema}.task_plans (id,workspace_id,start_date,duration_days) VALUES ('{added}','{workspace}',DATE '2027-01-12',1)")).await;
        sql(format!("UPDATE {test_schema}.milestones SET date = DATE '2027-01-18' WHERE id = '{launch}'")).await;

        let moved = request(&app, "member", Method::GET, &format!("{BASE}/{}", id(&kickoff)), Value::Null, StatusCode::OK)
            .await;
        assert_eq!(moved["summary"], json!({"moved": 2, "added": 1, "removed": 1, "unscheduled": 0, "finishVarianceDays": 4}));
        let slipped = item(&moved, design);
        assert_eq!(slipped["change"], "moved");
        assert_eq!(slipped["liveStart"], "2027-01-06");
        assert_eq!((slipped["startVarianceDays"].clone(), slipped["finishVarianceDays"].clone()), (json!(2), json!(2)));
        assert_eq!(item(&moved, launch)["finishVarianceDays"], 3);
        let scheduled = item(&moved, loose);
        assert_eq!(scheduled["change"], "scheduled");
        assert_eq!(scheduled["liveFinish"], "2027-01-19");
        assert_eq!(scheduled["startVarianceDays"], Value::Null);
        assert_eq!(item(&moved, added)["change"], "added");
        // The removed task keeps its saved label and dates, and comes last.
        let items = moved["items"].as_array().unwrap();
        let removed = items.last().unwrap();
        assert_eq!(removed["sourceId"], json!(build));
        assert_eq!(removed["change"], "removed");
        assert_eq!(removed["label"], "Build");
        assert_eq!(removed["baselineFinish"], "2027-01-13");
        assert_eq!(removed["liveStart"], Value::Null);

        // Baselines never change: there is no route to edit or delete one.
        request(&app, "admin", Method::PATCH, &format!("{BASE}/{}", id(&approved)), json!({"name": "x"}), StatusCode::METHOD_NOT_ALLOWED)
            .await;
        request(&app, "admin", Method::DELETE, &format!("{BASE}/{}", id(&approved)), Value::Null, StatusCode::METHOD_NOT_ALLOWED)
            .await;

        // Authority is current: a lead who stops leading and a demoted admin save nothing.
        sql(format!("UPDATE {test_schema}.projects SET lead_id = NULL WHERE id = '{alpha}'")).await;
        request(&app, "lead", Method::POST, BASE, save(alpha, "Later"), StatusCode::FORBIDDEN).await;
        sql(format!("UPDATE {test_schema}.members SET role = 'member' WHERE id = '{admin}'")).await;
        request(&app, "admin", Method::POST, BASE, save(alpha, "Later"), StatusCode::FORBIDDEN).await;
        sql(format!("UPDATE {test_schema}.projects SET lead_id = '{guest}' WHERE id = '{alpha}'")).await;
        request(&app, "guest", Method::POST, BASE, save(alpha, "Later"), StatusCode::FORBIDDEN).await;

        // Malformed requests.
        request(&app, "member", Method::GET, &format!("{BASE}/not-a-uuid"), Value::Null, StatusCode::BAD_REQUEST)
            .await;
        request(&app, "member", Method::GET, BASE, Value::Null, StatusCode::BAD_REQUEST).await;
        request(&app, "member", Method::POST, BASE, json!({"projectId": alpha, "name": "x", "extra": 1}), StatusCode::BAD_REQUEST)
            .await;

        // Saving writes one audited baseline row and nothing else.
        let audit: Vec<String> = sqlx::query_scalar(&format!(
            "SELECT action FROM {test_schema}.activity WHERE workspace_id=$1 ORDER BY action",
        ))
        .bind(workspace)
        .fetch_all(&test_pool)
        .await
        .unwrap();
        assert_eq!(audit, ["plan_baselines.insert", "plan_baselines.insert"]);
    })
    .await;
    sqlx::raw_sql(&format!("DROP SCHEMA {schema} CASCADE"))
        .execute(&pool)
        .await
        .unwrap();
    result.unwrap();
}
