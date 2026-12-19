// Spec docs/spec/planning-time.md PT-4 (plan 0005 T4): the project's lead
// or an admin sets an appetite in days for the project or a phase and marks
// tasks must-have or nice-to-have; the live forecast is read against it and
// nice-to-have scope is flagged while it runs over. Plan dates never change.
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

const FIXTURE_SECRET: &str = "taff-appetites-fixture-secret-not-for-production";
const ORIGIN: &str = "http://localhost:3000";
const BASE: &str = "/api/appetites";

async fn request(
    app: &Router,
    user: &str,
    method: Method,
    path: &str,
    input: Value,
    status: StatusCode,
) -> Value {
    let token = format!("appetite-fixture-{user}");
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
async fn appetites_read_the_forecast_and_flag_nice_to_have_scope() {
    let Ok(database) = std::env::var("TEST_DATABASE_URL") else {
        assert!(
            std::env::var_os("TAFF_REQUIRE_SQL_PARITY").is_none(),
            "appetites integration requires TEST_DATABASE_URL"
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
        "appetites integration requires a loopback _test database"
    );
    let pool = PgPool::connect_with(options).await.unwrap();
    let schema = format!("appetites_{}", Uuid::new_v4().simple());
    let [
        workspace,
        outside,
        alpha,
        beta,
        old_project,
        foreign_project,
        phase,
        foreign_phase,
        design,
        build,
        polish,
        elsewhere,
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
        "project_phases",
        "appetites",
        "task_scope",
        "activity",
    ] {
        sqlx::query(&format!(
            "CREATE TABLE {table} (LIKE public.{table} INCLUDING ALL)"
        ))
        .execute(&mut *fixture)
        .await
        .unwrap();
    }
    // The keys and audit triggers migration 0059 relies on.
    sqlx::raw_sql(
        "ALTER TABLE tasks ADD UNIQUE (workspace_id, id);
         ALTER TABLE appetites ADD FOREIGN KEY (workspace_id, project_id)
           REFERENCES projects (workspace_id, id) ON DELETE CASCADE;
         ALTER TABLE appetites ADD FOREIGN KEY (phase_id)
           REFERENCES project_phases (id) ON DELETE CASCADE;
         ALTER TABLE task_scope ADD FOREIGN KEY (workspace_id, appetite_id)
           REFERENCES appetites (workspace_id, id) ON DELETE CASCADE;
         ALTER TABLE task_scope ADD FOREIGN KEY (workspace_id, task_id)
           REFERENCES tasks (workspace_id, id) ON DELETE CASCADE;
         CREATE TRIGGER appetites_audit_change AFTER INSERT OR UPDATE OR DELETE
           ON appetites FOR EACH ROW EXECUTE FUNCTION public.taff_audit_change();
         CREATE TRIGGER task_scope_audit_change AFTER INSERT OR UPDATE OR DELETE
           ON task_scope FOR EACH ROW EXECUTE FUNCTION public.taff_audit_change();",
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
         SELECT name,name,'appetite-fixture-' || name,now() + interval '1 hour'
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
         ($1,$5,'Alpha',false,$7),($2,$5,'Beta',false,$7),($3,$5,'Old',true,$7),
         ($4,$6,'Foreign',false,NULL)",
    )
    .bind(alpha)
    .bind(beta)
    .bind(old_project)
    .bind(foreign_project)
    .bind(workspace)
    .bind(outside)
    .bind(lead)
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO project_phases (id,workspace_id,project_id,name,position,start_date,end_date) VALUES
         ($1,$3,$4,'Build',0,DATE '2027-01-11',DATE '2027-01-20'),
         ($2,$3,$5,'Other',0,DATE '2027-01-11',DATE '2027-01-20')",
    )
    .bind(phase)
    .bind(foreign_phase)
    .bind(workspace)
    .bind(alpha)
    .bind(beta)
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO tasks (id,workspace_id,project_id,owner_id,number,title) VALUES
         ($1,$5,$6,$8,1,'Design'),($2,$5,$6,$8,2,'Build'),($3,$5,$6,$8,3,'Polish'),
         ($4,$5,$7,$8,4,'Elsewhere')",
    )
    .bind(design)
    .bind(build)
    .bind(polish)
    .bind(elsewhere)
    .bind(workspace)
    .bind(alpha)
    .bind(beta)
    .bind(member)
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO task_plans (id,workspace_id,start_date,duration_days) VALUES
         ($1,$4,DATE '2027-01-04',5),($2,$4,DATE '2027-01-11',3),($3,$4,DATE '2027-01-14',4)",
    )
    .bind(design)
    .bind(build)
    .bind(polish)
    .bind(workspace)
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
        let project = |project: Uuid, days: i32| json!({"projectId": project, "days": days});
        let list = |project: Uuid| format!("{BASE}?projectId={project}");
        let one = |appetite: &Value| format!("{BASE}/{}", id(appetite));
        let scope = |appetite: &Value, task: Uuid| format!("{BASE}/{}/tasks/{task}", id(appetite));
        let sql = |statement: String| {
            let pool = test_pool.clone();
            async move { sqlx::query(&statement).execute(&pool).await.unwrap() }
        };
        let task = |appetite: &Value, task: Uuid| -> Value {
            appetite["tasks"]
                .as_array()
                .unwrap()
                .iter()
                .find(|item| item["taskId"] == json!(task))
                .cloned()
                .unwrap_or_else(|| panic!("{task} in {appetite}"))
        };
        let numbers = |appetite: &Value| -> Vec<i64> {
            appetite["tasks"].as_array().unwrap().iter().map(|item| item["number"].as_i64().unwrap()).collect()
        };

        // PT-4.1: the project's lead or an admin sets an appetite; nobody else.
        for user in ["member", "guest"] {
            request(&app, user, Method::POST, BASE, project(alpha, 10), StatusCode::FORBIDDEN).await;
        }
        request(&app, "outsider", Method::POST, BASE, project(alpha, 10), StatusCode::NOT_FOUND).await;
        request(&app, "admin", Method::POST, BASE, project(foreign_project, 10), StatusCode::NOT_FOUND).await;
        request(&app, "admin", Method::POST, BASE, project(old_project, 10), StatusCode::CONFLICT).await;
        for days in [0, 1001, -3] {
            request(&app, "lead", Method::POST, BASE, project(alpha, days), StatusCode::BAD_REQUEST).await;
        }
        request(&app, "lead", Method::POST, BASE, json!({"projectId": alpha, "phaseId": foreign_phase, "days": 5}), StatusCode::BAD_REQUEST)
            .await;

        // With no scope yet the project's appetite reads the whole plan:
        // 4 January to 17 January is 14 days against 10.
        let whole = request(&app, "lead", Method::POST, BASE, project(alpha, 10), StatusCode::CREATED).await;
        assert_eq!(whole["phaseId"], Value::Null);
        assert_eq!(whole["start"], "2027-01-04");
        assert_eq!(whole["forecastEnd"], "2027-01-17");
        assert_eq!(whole["forecastDays"], 14);
        assert_eq!(whole["overDays"], 4);
        assert_eq!(whole["mustForecastEnd"], Value::Null);
        assert_eq!(whole["version"], 1);
        request(&app, "admin", Method::POST, BASE, project(alpha, 12), StatusCode::CONFLICT).await;
        let part = request(&app, "admin", Method::POST, BASE, json!({"projectId": alpha, "phaseId": phase, "days": 7}), StatusCode::CREATED)
            .await;
        assert_eq!(part["phaseName"], "Build");
        assert_eq!(part["start"], "2027-01-11");
        assert_eq!((part["forecastEnd"].clone(), part["overDays"].clone()), (Value::Null, json!(0)));
        request(&app, "admin", Method::POST, BASE, json!({"projectId": alpha, "phaseId": phase, "days": 9}), StatusCode::CONFLICT)
            .await;

        // Scope: only the project's live tasks, only by its editors.
        let must = json!({"importance": "must"});
        let nice = json!({"importance": "nice"});
        request(&app, "member", Method::PUT, &scope(&whole, design), must.clone(), StatusCode::FORBIDDEN).await;
        request(&app, "outsider", Method::PUT, &scope(&whole, design), must.clone(), StatusCode::NOT_FOUND).await;
        request(&app, "lead", Method::PUT, &scope(&whole, elsewhere), must.clone(), StatusCode::BAD_REQUEST).await;
        request(&app, "lead", Method::PUT, &scope(&whole, Uuid::new_v4()), must.clone(), StatusCode::BAD_REQUEST).await;
        request(&app, "lead", Method::PUT, &scope(&whole, design), json!({"importance": "maybe"}), StatusCode::BAD_REQUEST)
            .await;
        request(&app, "lead", Method::PUT, &scope(&whole, polish), nice.clone(), StatusCode::OK).await;
        request(&app, "lead", Method::PUT, &scope(&whole, build), must.clone(), StatusCode::OK).await;
        let scoped = request(&app, "lead", Method::PUT, &scope(&whole, design), must.clone(), StatusCode::OK).await;
        // Must-have first, then by number; the forecast runs 4 days over, so
        // the nice-to-have task is flagged for review.
        assert_eq!(numbers(&scoped), [1, 2, 3]);
        assert_eq!(scoped["forecastEnd"], "2027-01-17");
        assert_eq!(scoped["mustForecastEnd"], "2027-01-13");
        assert_eq!(scoped["overDays"], 4);
        assert_eq!(task(&scoped, polish)["review"], true);
        assert_eq!(task(&scoped, polish)["forecastEnd"], "2027-01-17");
        assert_eq!(task(&scoped, build)["review"], false);

        // Setting the same importance again changes nothing; a change counts.
        let again = request(&app, "lead", Method::PUT, &scope(&whole, polish), nice.clone(), StatusCode::OK).await;
        assert_eq!(task(&again, polish)["version"], 1);
        let raised = request(&app, "admin", Method::PUT, &scope(&whole, polish), must.clone(), StatusCode::OK).await;
        assert_eq!(task(&raised, polish)["version"], 2);
        assert_eq!(task(&raised, polish)["review"], false);
        assert_eq!(raised["mustForecastEnd"], "2027-01-17");
        request(&app, "lead", Method::PUT, &scope(&whole, polish), nice.clone(), StatusCode::OK).await;

        // A done nice-to-have task is not flagged.
        sql(format!("UPDATE {test_schema}.tasks SET status = 'done' WHERE id = '{polish}'")).await;
        let done = request(&app, "guest", Method::GET, &one(&whole), Value::Null, StatusCode::OK).await;
        assert_eq!(task(&done, polish)["review"], false);
        sql(format!("UPDATE {test_schema}.tasks SET status = 'todo' WHERE id = '{polish}'")).await;

        // Changing the appetite needs its version and leaves the plan alone.
        request(&app, "lead", Method::PATCH, &one(&whole), json!({"version": 9, "days": 14}), StatusCode::CONFLICT).await;
        request(&app, "member", Method::PATCH, &one(&whole), json!({"version": 1, "days": 14}), StatusCode::FORBIDDEN).await;
        request(&app, "lead", Method::PATCH, &one(&whole), json!({"version": 1, "days": 0}), StatusCode::BAD_REQUEST).await;
        let wider = request(&app, "lead", Method::PATCH, &one(&whole), json!({"version": 1, "days": 14}), StatusCode::OK).await;
        assert_eq!((wider["version"].clone(), wider["overDays"].clone()), (json!(2), json!(0)));
        assert_eq!(task(&wider, polish)["review"], false);
        let start: chrono::NaiveDate = sqlx::query_scalar(&format!(
            "SELECT start_date FROM {test_schema}.task_plans WHERE id = $1"
        ))
        .bind(polish)
        .fetch_one(&test_pool)
        .await
        .unwrap();
        assert_eq!(start.to_string(), "2027-01-14");

        // A phase's appetite runs from the phase's start over its own scope.
        request(&app, "lead", Method::PUT, &scope(&part, build), must.clone(), StatusCode::OK).await;
        let phase_read = request(&app, "lead", Method::PUT, &scope(&part, polish), nice.clone(), StatusCode::OK).await;
        assert_eq!(phase_read["forecastDays"], 7);
        assert_eq!(phase_read["overDays"], 0);
        let tight = request(&app, "lead", Method::PATCH, &one(&part), json!({"version": 1, "days": 5}), StatusCode::OK).await;
        assert_eq!(tight["overDays"], 2);
        assert_eq!(task(&tight, polish)["review"], true);

        // Whoever reads the timeline reads the appetites, the project's first.
        let read = request(&app, "guest", Method::GET, &list(alpha), Value::Null, StatusCode::OK).await;
        assert_eq!(read["canManage"], false);
        let appetites = read["appetites"].as_array().unwrap();
        assert_eq!((appetites.len(), appetites[0]["id"].clone()), (2, whole["id"].clone()));
        let read = request(&app, "lead", Method::GET, &list(alpha), Value::Null, StatusCode::OK).await;
        assert_eq!(read["canManage"], true);
        let read = request(&app, "lead", Method::GET, &list(old_project), Value::Null, StatusCode::OK).await;
        assert_eq!((read["canManage"].clone(), read["appetites"].clone()), (json!(false), json!([])));
        request(&app, "outsider", Method::GET, &list(alpha), Value::Null, StatusCode::NOT_FOUND).await;
        request(&app, "outsider", Method::GET, &one(&whole), Value::Null, StatusCode::NOT_FOUND).await;
        request(&app, "member", Method::GET, &format!("{BASE}/{}", Uuid::new_v4()), Value::Null, StatusCode::NOT_FOUND).await;

        // Removing scope is idempotent; an archived task leaves the scope.
        request(&app, "member", Method::DELETE, &scope(&part, polish), Value::Null, StatusCode::FORBIDDEN).await;
        request(&app, "lead", Method::DELETE, &scope(&part, polish), Value::Null, StatusCode::OK).await;
        let removed = request(&app, "lead", Method::DELETE, &scope(&part, polish), Value::Null, StatusCode::OK).await;
        assert_eq!(numbers(&removed), [2]);
        sql(format!("UPDATE {test_schema}.tasks SET archived_at = now() WHERE id = '{build}'")).await;
        let archived = request(&app, "member", Method::GET, &one(&whole), Value::Null, StatusCode::OK).await;
        assert_eq!(numbers(&archived), [1, 3]);
        request(&app, "lead", Method::PUT, &scope(&whole, build), must.clone(), StatusCode::BAD_REQUEST).await;

        // Authority is current: a lead who stops leading, a demoted admin and
        // a guest lead change nothing.
        sql(format!("UPDATE {test_schema}.projects SET lead_id = NULL WHERE id = '{alpha}'")).await;
        request(&app, "lead", Method::PUT, &scope(&whole, design), nice.clone(), StatusCode::FORBIDDEN).await;
        sql(format!("UPDATE {test_schema}.members SET role = 'member' WHERE id = '{admin}'")).await;
        request(&app, "admin", Method::PATCH, &one(&whole), json!({"version": 2, "days": 20}), StatusCode::FORBIDDEN).await;
        sql(format!("UPDATE {test_schema}.projects SET lead_id = '{guest}' WHERE id = '{alpha}'")).await;
        request(&app, "guest", Method::DELETE, &scope(&whole, design), Value::Null, StatusCode::FORBIDDEN).await;

        // Deleting a phase takes its appetite with it.
        let mut gone = test_pool.begin().await.unwrap();
        let path = format!("SET LOCAL search_path TO {test_schema}, public");
        sqlx::query(&path).execute(&mut *gone).await.unwrap();
        sqlx::query("SELECT set_config('taff.actor_id','system:test-fixture',true)")
            .execute(&mut *gone)
            .await
            .unwrap();
        sqlx::query(&format!("DELETE FROM {test_schema}.project_phases WHERE id = $1"))
            .bind(phase)
            .execute(&mut *gone)
            .await
            .unwrap();
        gone.commit().await.unwrap();
        let read = request(&app, "member", Method::GET, &list(alpha), Value::Null, StatusCode::OK).await;
        assert_eq!(read["appetites"].as_array().unwrap().len(), 1);

        // Malformed requests.
        request(&app, "member", Method::GET, &format!("{BASE}/not-a-uuid"), Value::Null, StatusCode::BAD_REQUEST).await;
        request(&app, "member", Method::GET, BASE, Value::Null, StatusCode::BAD_REQUEST).await;
        request(&app, "lead", Method::POST, BASE, json!({"projectId": alpha, "days": 3, "extra": 1}), StatusCode::BAD_REQUEST)
            .await;
        request(&app, "lead", Method::DELETE, &one(&whole), Value::Null, StatusCode::METHOD_NOT_ALLOWED).await;

        // Every change is audited, on the two new tables only.
        let audit: Vec<String> = sqlx::query_scalar(&format!(
            "SELECT DISTINCT action FROM {test_schema}.activity WHERE workspace_id=$1 ORDER BY action",
        ))
        .bind(workspace)
        .fetch_all(&test_pool)
        .await
        .unwrap();
        assert_eq!(
            audit,
            [
                "appetites.delete",
                "appetites.insert",
                "appetites.update",
                "task_scope.delete",
                "task_scope.insert",
                "task_scope.update",
            ]
        );
    })
    .await;
    sqlx::raw_sql(&format!("DROP SCHEMA {schema} CASCADE"))
        .execute(&pool)
        .await
        .unwrap();
    result.unwrap();
}
