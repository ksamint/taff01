// Spec docs/spec/workflow.md WF-2 (plan 0005 E2): admins and team leads keep
// named states inside the four statuses; a task's editor gives it one of its
// current status; anyone in the organization but a guest reads them.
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

const FIXTURE_SECRET: &str = "taff-states-fixture-secret-not-for-production";
const ORIGIN: &str = "http://localhost:3000";
const BASE: &str = "/api/workflow-states";

async fn request(
    app: &Router,
    user: &str,
    method: Method,
    path: &str,
    input: Value,
    status: StatusCode,
) -> Value {
    let token = format!("state-fixture-{user}");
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
async fn named_states_stay_inside_their_status_and_follow_current_authority() {
    let Ok(database) = std::env::var("TEST_DATABASE_URL") else {
        assert!(
            std::env::var_os("TAFF_REQUIRE_SQL_PARITY").is_none(),
            "workflow states integration requires TEST_DATABASE_URL"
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
        "workflow states integration requires a loopback _test database"
    );
    let pool = PgPool::connect_with(options).await.unwrap();
    let schema = format!("states_{}", Uuid::new_v4().simple());
    let [
        workspace,
        outside,
        team,
        alpha,
        beta,
        old_project,
        foreign_project,
        mine,
        admin,
        lead,
        member,
        colleague,
        guest,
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
        "tasks",
        "teams",
        "project_teams",
        "workflow_states",
        "task_states",
        "activity",
    ] {
        sqlx::query(&format!(
            "CREATE TABLE {table} (LIKE public.{table} INCLUDING ALL)"
        ))
        .execute(&mut *fixture)
        .await
        .unwrap();
    }
    // The keys migration 0056 relies on.
    sqlx::raw_sql(
        "ALTER TABLE workflow_states ADD FOREIGN KEY (workspace_id, team_id)
           REFERENCES teams (workspace_id, id) ON DELETE CASCADE;
         ALTER TABLE workflow_states ADD FOREIGN KEY (workspace_id, project_id)
           REFERENCES projects (workspace_id, id) ON DELETE CASCADE;
         ALTER TABLE task_states ADD FOREIGN KEY (workspace_id, task_id)
           REFERENCES tasks (workspace_id, id) ON DELETE CASCADE;
         ALTER TABLE task_states ADD FOREIGN KEY (workspace_id, state_id)
           REFERENCES workflow_states (workspace_id, id) ON DELETE CASCADE;",
    )
    .execute(&mut *fixture)
    .await
    .unwrap();
    for table in ["workflow_states", "task_states"] {
        sqlx::query(&format!(
            "CREATE TRIGGER {table}_audit_change AFTER INSERT OR UPDATE OR DELETE
             ON {table} FOR EACH ROW EXECUTE FUNCTION public.taff_audit_change()"
        ))
        .execute(&mut *fixture)
        .await
        .unwrap();
    }
    let people = ["admin", "lead", "member", "colleague", "guest", "outsider"];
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
         SELECT name,name,'state-fixture-' || name,now() + interval '1 hour'
         FROM unnest($1::text[]) AS users(name)",
    )
    .bind(people)
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query("INSERT INTO workspaces (id,name) VALUES ($1,'States'),($2,'Outside')")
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
         ($6,$1,'colleague','Colleague','person','member'),
         ($7,$1,'guest','Guest','person','guest'),
         ($8,$2,'outsider','Outsider','person','admin')",
    )
    .bind(workspace)
    .bind(outside)
    .bind(admin)
    .bind(lead)
    .bind(member)
    .bind(colleague)
    .bind(guest)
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
    .bind(old_project)
    .bind(foreign_project)
    .bind(workspace)
    .bind(outside)
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO teams (id,workspace_id,name,lead_member_id) VALUES ($1,$2,'Design',$3)",
    )
    .bind(team)
    .bind(workspace)
    .bind(lead)
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query("INSERT INTO project_teams (workspace_id,project_id,team_id) VALUES ($1,$2,$3)")
        .bind(workspace)
        .bind(alpha)
        .bind(team)
        .execute(&mut *fixture)
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO tasks (id,workspace_id,project_id,owner_id,number,title,status)
         VALUES ($1,$2,$3,$4,1,'Mine','todo')",
    )
    .bind(mine)
    .bind(workspace)
    .bind(alpha)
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
        let for_team = |category: &str, name: &str| {
            json!({"teamId": team, "category": category, "name": name})
        };
        let for_project = |project: Uuid, category: &str, name: &str| {
            json!({"projectId": project, "category": category, "name": name})
        };
        let edit = |state: &Value, name: &str, position: i64, archived: bool| {
            json!({"version": state["version"], "name": name, "position": position,
                   "archived": archived})
        };
        let task_path = format!("{BASE}/tasks/{mine}");
        let set = |state: &Value| json!({"stateId": state["id"]});
        let sql = |statement: String| {
            let pool = test_pool.clone();
            async move { sqlx::query(&statement).execute(&pool).await.unwrap() }
        };

        // WF-2.1: an admin or the team's lead keeps the states; nobody else.
        request(&app, "member", Method::POST, BASE, for_team("todo", "Triage"), StatusCode::FORBIDDEN)
            .await;
        for user in ["guest", "outsider"] {
            request(&app, user, Method::POST, BASE, for_team("todo", "Triage"), StatusCode::NOT_FOUND)
                .await;
        }
        let triage = request(&app, "lead", Method::POST, BASE, for_team("todo", " Triage "), StatusCode::CREATED)
            .await;
        assert_eq!(triage["name"], "Triage");
        assert_eq!(triage["teamId"], json!(team));
        assert_eq!(triage["position"], 0);
        request(&app, "admin", Method::POST, BASE, for_team("todo", "triage"), StatusCode::CONFLICT)
            .await;
        let checking = request(&app, "admin", Method::POST, BASE, for_team("needs_review", "Triage"), StatusCode::CREATED)
            .await;
        let waiting = request(&app, "admin", Method::POST, BASE, for_project(alpha, "todo", "Waiting on client"), StatusCode::CREATED)
            .await;
        let ready = request(&app, "lead", Method::POST, BASE, for_project(alpha, "todo", "Ready"), StatusCode::CREATED)
            .await;
        assert_eq!(ready["position"], 1);
        let building = request(&app, "lead", Method::POST, BASE, for_project(alpha, "in_progress", "Building"), StatusCode::CREATED)
            .await;
        // The lead of a team leads nothing outside it.
        request(&app, "lead", Method::POST, BASE, for_project(beta, "todo", "Ready"), StatusCode::FORBIDDEN)
            .await;
        let beta_ready = request(&app, "admin", Method::POST, BASE, for_project(beta, "todo", "Ready"), StatusCode::CREATED)
            .await;
        request(&app, "admin", Method::POST, BASE, for_project(old_project, "todo", "Ready"), StatusCode::CONFLICT)
            .await;
        request(&app, "admin", Method::POST, BASE, for_project(foreign_project, "todo", "Ready"), StatusCode::NOT_FOUND)
            .await;
        request(&app, "admin", Method::POST, BASE, for_team("blocked", "Nope"), StatusCode::BAD_REQUEST)
            .await;
        request(&app, "admin", Method::POST, BASE, json!({"teamId": team, "projectId": alpha, "category": "todo", "name": "Both"}), StatusCode::BAD_REQUEST)
            .await;
        request(&app, "admin", Method::POST, BASE, json!({"category": "todo", "name": "Neither"}), StatusCode::BAD_REQUEST)
            .await;
        request(&app, "admin", Method::POST, BASE, for_team("todo", &"x".repeat(41)), StatusCode::BAD_REQUEST)
            .await;

        // Reading: anyone in the organization but a guest; only managers may manage.
        let read = request(&app, "member", Method::GET, &format!("{BASE}?teamId={team}"), Value::Null, StatusCode::OK)
            .await;
        assert_eq!(read["canManage"], false);
        assert_eq!(read["states"].as_array().unwrap().len(), 2);
        let read = request(&app, "lead", Method::GET, &format!("{BASE}?projectId={alpha}"), Value::Null, StatusCode::OK)
            .await;
        assert_eq!(read["canManage"], true);
        let names: Vec<&str> = read["states"].as_array().unwrap().iter().map(|s| s["name"].as_str().unwrap()).collect();
        assert_eq!(names, ["Waiting on client", "Ready", "Building"]);
        assert_eq!(read["inherited"].as_array().unwrap().len(), 2);
        let read = request(&app, "lead", Method::GET, &format!("{BASE}?projectId={beta}"), Value::Null, StatusCode::OK)
            .await;
        assert_eq!(read["canManage"], false);
        assert_eq!(read["inherited"], json!([]));
        for user in ["guest", "outsider"] {
            request(&app, user, Method::GET, &format!("{BASE}?teamId={team}"), Value::Null, StatusCode::NOT_FOUND)
                .await;
            request(&app, user, Method::GET, &format!("{BASE}/{}", id(&triage)), Value::Null, StatusCode::NOT_FOUND)
                .await;
        }
        request(&app, "member", Method::GET, &format!("{BASE}/{}", id(&triage)), Value::Null, StatusCode::OK)
            .await;
        request(&app, "member", Method::GET, &format!("{BASE}?teamId={team}&projectId={alpha}"), Value::Null, StatusCode::BAD_REQUEST)
            .await;

        // Reorder inside a scope and status; a stale version is a conflict.
        let moved = request(&app, "lead", Method::PATCH, &format!("{BASE}/{}", id(&ready)), edit(&ready, "Ready", 0, false), StatusCode::OK)
            .await;
        assert_eq!(moved["position"], 0);
        request(&app, "lead", Method::PATCH, &format!("{BASE}/{}", id(&waiting)), edit(&waiting, "Waiting", 0, false), StatusCode::CONFLICT)
            .await;
        let waiting = request(&app, "member", Method::GET, &format!("{BASE}/{}", id(&waiting)), Value::Null, StatusCode::OK)
            .await;
        assert_eq!(waiting["position"], 1);
        request(&app, "member", Method::PATCH, &format!("{BASE}/{}", id(&waiting)), edit(&waiting, "Waiting", 0, false), StatusCode::FORBIDDEN)
            .await;
        request(&app, "lead", Method::PATCH, &format!("{BASE}/{}", id(&waiting)), edit(&moved, "ready", 0, false), StatusCode::CONFLICT)
            .await;

        // WF-2.2: the task's editor picks an active state of its status for its project.
        let view = request(&app, "member", Method::GET, &task_path, Value::Null, StatusCode::OK).await;
        assert_eq!(view["category"], "todo");
        assert_eq!(view["canSet"], true);
        assert_eq!(view["stateId"], Value::Null);
        let names: Vec<&str> = view["states"].as_array().unwrap().iter().map(|s| s["name"].as_str().unwrap()).collect();
        assert_eq!(names, ["Triage", "Ready", "Waiting on client"]);
        let view = request(&app, "colleague", Method::GET, &task_path, Value::Null, StatusCode::OK).await;
        assert_eq!(view["canSet"], false);
        request(&app, "colleague", Method::PUT, &task_path, set(&triage), StatusCode::FORBIDDEN).await;
        request(&app, "guest", Method::GET, &task_path, Value::Null, StatusCode::NOT_FOUND).await;
        request(&app, "outsider", Method::PUT, &task_path, set(&triage), StatusCode::NOT_FOUND).await;
        for wrong in [&building, &checking, &beta_ready] {
            request(&app, "member", Method::PUT, &task_path, set(wrong), StatusCode::BAD_REQUEST).await;
        }
        let view = request(&app, "member", Method::PUT, &task_path, set(&triage), StatusCode::OK).await;
        assert_eq!(view["stateId"], json!(triage["id"]));
        let view = request(&app, "admin", Method::PUT, &task_path, set(&waiting), StatusCode::OK).await;
        assert_eq!(view["stateId"], json!(waiting["id"]));

        // A status change never follows the label, and a label from another status is not shown.
        sql(format!("UPDATE {test_schema}.tasks SET status = 'in_progress' WHERE id = '{mine}'")).await;
        let view = request(&app, "member", Method::GET, &task_path, Value::Null, StatusCode::OK).await;
        assert_eq!(view["category"], "in_progress");
        assert_eq!(view["stateId"], Value::Null);
        sql(format!("UPDATE {test_schema}.tasks SET status = 'todo' WHERE id = '{mine}'")).await;
        let view = request(&app, "member", Method::GET, &task_path, Value::Null, StatusCode::OK).await;
        assert_eq!(view["stateId"], json!(waiting["id"]));

        // Archiving hides the label without moving the task; restoring shows it again.
        let archived = request(&app, "admin", Method::PATCH, &format!("{BASE}/{}", id(&waiting)), edit(&waiting, "Waiting on client", 1, true), StatusCode::OK)
            .await;
        assert!(archived["archivedAt"].is_string());
        let view = request(&app, "member", Method::GET, &task_path, Value::Null, StatusCode::OK).await;
        assert_eq!(view["stateId"], Value::Null);
        assert_eq!(view["category"], "todo");
        request(&app, "member", Method::PUT, &task_path, set(&waiting), StatusCode::BAD_REQUEST).await;
        let reused = request(&app, "admin", Method::POST, BASE, for_project(alpha, "todo", "Waiting on client"), StatusCode::CREATED)
            .await;
        request(&app, "admin", Method::PATCH, &format!("{BASE}/{}", id(&waiting)), edit(&archived, "Waiting on client", 1, false), StatusCode::CONFLICT)
            .await;
        request(&app, "admin", Method::PATCH, &format!("{BASE}/{}", id(&reused)), edit(&reused, "Done with client", 2, true), StatusCode::OK)
            .await;
        let restored = request(&app, "admin", Method::PATCH, &format!("{BASE}/{}", id(&waiting)), edit(&archived, "Waiting on client", 1, false), StatusCode::OK)
            .await;
        assert_eq!(restored["archivedAt"], Value::Null);
        let view = request(&app, "member", Method::GET, &task_path, Value::Null, StatusCode::OK).await;
        assert_eq!(view["stateId"], json!(waiting["id"]));

        // Clearing is idempotent.
        request(&app, "member", Method::DELETE, &task_path, Value::Null, StatusCode::NO_CONTENT).await;
        request(&app, "member", Method::DELETE, &task_path, Value::Null, StatusCode::NO_CONTENT).await;
        request(&app, "colleague", Method::DELETE, &task_path, Value::Null, StatusCode::FORBIDDEN).await;
        let view = request(&app, "member", Method::PUT, &task_path, set(&triage), StatusCode::OK).await;
        assert_eq!(view["stateId"], json!(triage["id"]));

        // A project that leaves the team loses the team's states and its lead's authority.
        sql(format!("DELETE FROM {test_schema}.project_teams WHERE project_id = '{alpha}'")).await;
        let view = request(&app, "member", Method::GET, &task_path, Value::Null, StatusCode::OK).await;
        assert_eq!(view["stateId"], Value::Null);
        assert!(view["states"].as_array().unwrap().iter().all(|s| s["teamId"].is_null()));
        request(&app, "lead", Method::POST, BASE, for_project(alpha, "todo", "Later"), StatusCode::FORBIDDEN)
            .await;

        // A lead who stops leading, an archived team or a demoted admin manage nothing.
        sql(format!("UPDATE {test_schema}.teams SET lead_member_id = NULL WHERE id = '{team}'")).await;
        request(&app, "lead", Method::POST, BASE, for_team("todo", "Later"), StatusCode::FORBIDDEN)
            .await;
        sql(format!("UPDATE {test_schema}.teams SET archived_at = now() WHERE id = '{team}'")).await;
        request(&app, "admin", Method::POST, BASE, for_team("todo", "Later"), StatusCode::CONFLICT)
            .await;
        let read = request(&app, "admin", Method::GET, &format!("{BASE}?teamId={team}"), Value::Null, StatusCode::OK)
            .await;
        assert_eq!(read["canManage"], false);
        sql(format!("UPDATE {test_schema}.members SET role = 'member' WHERE id = '{admin}'")).await;
        request(&app, "admin", Method::POST, BASE, for_project(beta, "todo", "Later"), StatusCode::FORBIDDEN)
            .await;
        sql(format!("UPDATE {test_schema}.members SET role = 'guest' WHERE id = '{member}'")).await;
        request(&app, "member", Method::GET, &task_path, Value::Null, StatusCode::NOT_FOUND).await;
        request(&app, "member", Method::PUT, &task_path, set(&triage), StatusCode::NOT_FOUND).await;

        // Malformed requests.
        request(&app, "colleague", Method::GET, &format!("{BASE}/not-a-uuid"), Value::Null, StatusCode::BAD_REQUEST)
            .await;
        request(&app, "colleague", Method::PUT, &task_path, json!({"stateId": triage["id"], "extra": 1}), StatusCode::BAD_REQUEST)
            .await;

        // States change nothing outside their two tables.
        let audit: Vec<String> = sqlx::query_scalar(&format!(
            "SELECT DISTINCT action FROM {test_schema}.activity WHERE workspace_id=$1 ORDER BY action",
        ))
        .bind(workspace)
        .fetch_all(&test_pool)
        .await
        .unwrap();
        for action in [
            "workflow_states.insert",
            "workflow_states.update",
            "task_states.insert",
            "task_states.update",
            "task_states.delete",
        ] {
            assert!(audit.iter().any(|item| item == action), "{action} audited");
        }
        assert!(
            audit.iter().all(|action| action.starts_with("workflow_states.")
                || action.starts_with("task_states.")),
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
