// Spec docs/spec/planning-time.md PT-6 (plan 0005 T6): an admin records a
// person's available hours per week and reads every person's workload; anyone
// else reads only their own. Planned task-days and logged hours stay apart.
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

const FIXTURE_SECRET: &str = "taff-capacity-fixture-secret-not-for-production";
const ORIGIN: &str = "http://localhost:3000";

async fn request(
    app: &Router,
    user: &str,
    method: Method,
    path: &str,
    input: Value,
    status: StatusCode,
) -> Value {
    let token = format!("capacity-fixture-{user}");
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

/// (name, [(plannedDays, plannedTasks, loggedHours, availableHours)]) per person.
type Grid = Vec<(String, Vec<(i64, i64, f64, Option<f64>)>)>;

fn grid(view: &Value) -> Grid {
    view["people"]
        .as_array()
        .unwrap()
        .iter()
        .map(|person| {
            let weeks = person["weeks"]
                .as_array()
                .unwrap()
                .iter()
                .map(|week| {
                    (
                        week["plannedDays"].as_i64().unwrap(),
                        week["plannedTasks"].as_i64().unwrap(),
                        week["loggedHours"].as_f64().unwrap(),
                        week["availableHours"].as_f64(),
                    )
                })
                .collect();
            (person["name"].as_str().unwrap().to_owned(), weeks)
        })
        .collect()
}

#[tokio::test]
async fn capacity_is_set_by_admins_and_workload_is_read_by_its_person() {
    let Ok(database) = std::env::var("TEST_DATABASE_URL") else {
        assert!(
            std::env::var_os("TAFF_REQUIRE_SQL_PARITY").is_none(),
            "capacity integration requires TEST_DATABASE_URL"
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
        "capacity integration requires a loopback _test database"
    );
    let pool = PgPool::connect_with(options).await.unwrap();
    let schema = format!("capacity_{}", Uuid::new_v4().simple());
    let [
        workspace,
        outside,
        alpha,
        old_project,
        admin,
        lead,
        member,
        guest,
        agent,
        stranger,
    ] = std::array::from_fn(|_| Uuid::new_v4());
    let tasks: [Uuid; 8] = std::array::from_fn(|_| Uuid::new_v4());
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
        "time_entries",
        "grants",
        "member_capacity",
        "activity",
    ] {
        sqlx::query(&format!(
            "CREATE TABLE {table} (LIKE public.{table} INCLUDING ALL)"
        ))
        .execute(&mut *fixture)
        .await
        .unwrap();
    }
    // The key and audit trigger migration 0061 relies on.
    sqlx::raw_sql(
        "ALTER TABLE member_capacity ADD FOREIGN KEY (workspace_id, member_id)
           REFERENCES members (workspace_id, id) ON DELETE CASCADE;
         CREATE TRIGGER member_capacity_audit_change AFTER INSERT OR UPDATE OR DELETE
           ON member_capacity FOR EACH ROW EXECUTE FUNCTION public.taff_audit_change();",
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
         SELECT name,name,'capacity-fixture-' || name,now() + interval '1 hour'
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
         ($8,$2,'outsider','Outsider','person','admin')",
    )
    .bind(workspace)
    .bind(outside)
    .bind(admin)
    .bind(lead)
    .bind(member)
    .bind(guest)
    .bind(agent)
    .bind(stranger)
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO members (id,workspace_id,user_id,name,kind) VALUES ($1,$2,NULL,'Helper','agent')",
    )
    .bind(agent)
    .bind(workspace)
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
    // 0: Member works it, Fri 8 Jan for five days (3 days, then 2).
    // 1: an agent works it, so it counts for its owner, Member (2 days).
    // 2: done; 3: archived; 4: in an archived project; 5: its plan is archived.
    // 6: Lead owns it, from 18 Jan for 30 days (7 in the last week shown).
    // 7: Member works it, but it ends before the weeks shown.
    sqlx::query(
        "INSERT INTO tasks (id,workspace_id,project_id,owner_id,worker_id,number,title,status,archived_at)
         SELECT id, $2, CASE WHEN n = 5 THEN $4 ELSE $3 END,
                CASE WHEN n IN (2, 3, 4, 5, 6, 8) THEN $7 WHEN n = 7 THEN $6 ELSE $5 END,
                CASE WHEN n = 2 THEN $8 WHEN n = 7 THEN NULL ELSE $7 END,
                n, 'Task ' || n,
                (CASE WHEN n = 3 THEN 'done' ELSE 'todo' END)::public.task_status,
                CASE WHEN n = 4 THEN now() END
         FROM unnest($1::uuid[]) WITH ORDINALITY AS t(id, n)",
    )
    .bind(tasks)
    .bind(workspace)
    .bind(alpha)
    .bind(old_project)
    .bind(admin)
    .bind(lead)
    .bind(member)
    .bind(agent)
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO task_plans (id,workspace_id,start_date,duration_days,archived_at)
         SELECT id, $2, start, days, CASE WHEN n = 6 THEN now() END
         FROM unnest($1::uuid[], $3::date[], $4::int[]) WITH ORDINALITY AS p(id, start, days, n)",
    )
    .bind(tasks)
    .bind(workspace)
    .bind(
        [
            "2027-01-08",
            "2027-01-11",
            "2027-01-05",
            "2027-01-05",
            "2027-01-05",
            "2027-01-05",
            "2027-01-18",
            "2026-12-01",
        ]
        .map(|day| day.parse::<chrono::NaiveDate>().unwrap()),
    )
    .bind([5, 2, 3, 3, 3, 3, 30, 10])
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO time_entries (workspace_id,task_id,person_id,minutes,day,note) VALUES
         ($1,$2,$3,90,DATE '2027-01-05','secret note'),
         ($1,$2,$3,30,DATE '2027-01-10','secret note'),
         ($1,$2,$3,45,DATE '2027-01-11','secret note'),
         ($1,$2,$3,600,DATE '2027-02-01','secret note'),
         ($1,$2,$4,60,DATE '2027-01-19','')",
    )
    .bind(workspace)
    .bind(tasks[0])
    .bind(member)
    .bind(lead)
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
        let read = |extra: &str| format!("/api/capacity?workspaceId={workspace}&from=2027-01-06&weeks=3{extra}");
        let put = |id: Uuid, week: &str| format!("/api/capacity/{id}/weeks/{week}");

        // PT-6.2: weeks start on Monday; an admin reads every person, by name,
        // never an agent; a task's days fall into the weeks they cover.
        let all = request(&app, "admin", Method::GET, &read(""), Value::Null, StatusCode::OK).await;
        assert_eq!(all["weeks"], json!(["2027-01-04", "2027-01-11", "2027-01-18"]));
        assert_eq!(all["canManage"], true);
        assert_eq!(
            grid(&all),
            [
                ("Admin".to_owned(), vec![(0, 0, 0.0, None); 3]),
                ("Guest".to_owned(), vec![(0, 0, 0.0, None); 3]),
                ("Lead".to_owned(), vec![(0, 0, 0.0, None), (0, 0, 0.0, None), (7, 1, 1.0, None)]),
                ("Member".to_owned(), vec![(3, 1, 2.0, None), (4, 2, 0.75, None), (0, 0, 0.0, None)]),
            ]
        );
        let text = all.to_string();
        assert!(!text.contains("secret note") && !text.contains("rate"), "{text}");

        // A person reads only their own weeks.
        let own = request(&app, "member", Method::GET, &read(""), Value::Null, StatusCode::OK).await;
        assert_eq!(own["canManage"], false);
        assert_eq!(grid(&own).len(), 1);
        assert_eq!(own["people"][0]["name"], "Member");
        assert_eq!(own["people"][0]["canEdit"], false);
        request(&app, "member", Method::GET, &read(&format!("&memberId={member}")), Value::Null, StatusCode::OK).await;
        request(&app, "member", Method::GET, &read(&format!("&memberId={lead}")), Value::Null, StatusCode::FORBIDDEN).await;
        let guest_view = request(&app, "guest", Method::GET, &read(""), Value::Null, StatusCode::OK).await;
        assert_eq!(guest_view["people"][0]["name"], "Guest");
        request(&app, "outsider", Method::GET, &read(""), Value::Null, StatusCode::NOT_FOUND).await;
        request(&app, "admin", Method::GET, &read(&format!("&memberId={agent}")), Value::Null, StatusCode::NOT_FOUND).await;
        request(&app, "admin", Method::GET, &read(&format!("&memberId={stranger}")), Value::Null, StatusCode::NOT_FOUND).await;
        for bad in ["&weeks=0", "&weeks=13", "&rate=1"] {
            let path = format!("/api/capacity?workspaceId={workspace}{bad}");
            request(&app, "admin", Method::GET, &path, Value::Null, StatusCode::BAD_REQUEST).await;
        }
        // With no start the read begins on this week's Monday.
        let now = request(&app, "admin", Method::GET, &format!("/api/capacity?workspaceId={workspace}"), Value::Null, StatusCode::OK).await;
        let first: chrono::NaiveDate = now["weeks"][0].as_str().unwrap().parse().unwrap();
        let today: chrono::NaiveDate = now["today"].as_str().unwrap().parse().unwrap();
        assert_eq!(now["weeks"].as_array().unwrap().len(), 6);
        assert_eq!(chrono::Datelike::weekday(&first), chrono::Weekday::Mon);
        assert!(first <= today && today - first < chrono::Duration::days(7));

        // PT-6.1: an admin records hours; the version guards each change.
        let hours = |value: f64| json!({"availableHours": value});
        let created = request(&app, "admin", Method::PUT, &put(member, "2027-01-04"), hours(32.5), StatusCode::OK).await;
        assert_eq!(created, json!({"memberId": member, "weekStart": "2027-01-04", "availableHours": 32.5, "version": 1}));
        request(&app, "admin", Method::PUT, &put(member, "2027-01-04"), hours(30.0), StatusCode::CONFLICT).await;
        let changed = request(&app, "admin", Method::PUT, &put(member, "2027-01-04"),
            json!({"availableHours": 37.5, "version": 1}), StatusCode::OK).await;
        assert_eq!(changed["version"], 2);
        request(&app, "admin", Method::PUT, &put(member, "2027-01-04"),
            json!({"availableHours": 20, "version": 1}), StatusCode::CONFLICT).await;
        request(&app, "admin", Method::PUT, &put(member, "2027-01-11"), hours(0.0), StatusCode::OK).await;
        for bad in [hours(-1.0), hours(168.5), hours(1.234), json!({"availableHours": 8, "note": "x"}), json!({})] {
            request(&app, "admin", Method::PUT, &put(member, "2027-01-18"), bad, StatusCode::BAD_REQUEST).await;
        }
        request(&app, "admin", Method::PUT, &put(member, "2027-01-05"), hours(8.0), StatusCode::BAD_REQUEST).await;
        request(&app, "admin", Method::PUT, &put(member, "not-a-day"), hours(8.0), StatusCode::BAD_REQUEST).await;
        request(&app, "admin", Method::PUT, &put(agent, "2027-01-04"), hours(8.0), StatusCode::NOT_FOUND).await;
        request(&app, "admin", Method::PUT, &put(Uuid::new_v4(), "2027-01-04"), hours(8.0), StatusCode::NOT_FOUND).await;
        request(&app, "admin", Method::PUT, &put(stranger, "2027-01-04"), hours(8.0), StatusCode::NOT_FOUND).await;
        // A person cannot set their own hours, nor a guest, nor an outsider.
        request(&app, "member", Method::PUT, &put(member, "2027-01-18"), hours(8.0), StatusCode::FORBIDDEN).await;
        request(&app, "lead", Method::PUT, &put(member, "2027-01-18"), hours(8.0), StatusCode::FORBIDDEN).await;
        request(&app, "guest", Method::PUT, &put(guest, "2027-01-18"), hours(8.0), StatusCode::FORBIDDEN).await;
        request(&app, "outsider", Method::PUT, &put(member, "2027-01-18"), hours(8.0), StatusCode::NOT_FOUND).await;

        let mine = request(&app, "member", Method::GET, &read(""), Value::Null, StatusCode::OK).await;
        assert_eq!(
            grid(&mine)[0].1,
            [(3, 1, 2.0, Some(37.5)), (4, 2, 0.75, Some(0.0)), (0, 0, 0.0, None)]
        );
        assert_eq!(mine["people"][0]["weeks"][0]["version"], 2);

        // Authority follows the role: a demoted admin sees only themselves.
        sqlx::query(&format!("UPDATE {test_schema}.members SET role='member' WHERE id=$1"))
            .bind(admin)
            .execute(&test_pool)
            .await
            .unwrap();
        let demoted = request(&app, "admin", Method::GET, &read(""), Value::Null, StatusCode::OK).await;
        assert_eq!(grid(&demoted).len(), 1);
        assert_eq!(demoted["canManage"], false);
        request(&app, "admin", Method::GET, &read(&format!("&memberId={member}")), Value::Null, StatusCode::FORBIDDEN).await;
        request(&app, "admin", Method::PUT, &put(member, "2027-01-18"), hours(8.0), StatusCode::FORBIDDEN).await;

        let audit: Vec<String> = sqlx::query_scalar(&format!(
            "SELECT DISTINCT action FROM {test_schema}.activity WHERE workspace_id=$1 ORDER BY action",
        ))
        .bind(workspace)
        .fetch_all(&test_pool)
        .await
        .unwrap();
        assert_eq!(audit, ["member_capacity.insert", "member_capacity.update"]);
    })
    .await;
    sqlx::raw_sql(&format!("DROP SCHEMA {schema} CASCADE"))
        .execute(&pool)
        .await
        .unwrap();
    result.unwrap();
}
