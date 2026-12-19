// Spec docs/spec/planning-time.md PT-2 (plan 0005 T2): one read-only Gantt
// over chosen projects, a team or a collection, from live plans only.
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

const FIXTURE_SECRET: &str = "taff-timelines-fixture-secret-not-for-production";
const ORIGIN: &str = "http://localhost:3000";
const BASE: &str = "/api/timelines";

async fn request(
    app: &Router,
    user: &str,
    method: Method,
    path: &str,
    input: Value,
    status: StatusCode,
) -> Value {
    let token = format!("timeline-fixture-{user}");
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
async fn one_timeline_covers_chosen_projects_a_team_or_a_collection() {
    let Ok(database) = std::env::var("TEST_DATABASE_URL") else {
        assert!(
            std::env::var_os("TAFF_REQUIRE_SQL_PARITY").is_none(),
            "combined timeline integration requires TEST_DATABASE_URL"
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
        "combined timeline integration requires a loopback _test database"
    );
    let pool = PgPool::connect_with(options).await.unwrap();
    let schema = format!("timelines_{}", Uuid::new_v4().simple());
    let [
        workspace,
        outside,
        alpha,
        beta,
        old_project,
        foreign_project,
        design,
        build,
        beta_task,
        launch,
        member,
        core,
        retired_team,
        program,
        wave,
        retired_collection,
        phase,
        inside_link,
        across_link,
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
        "teams",
        "project_teams",
        "collections",
        "collection_projects",
    ] {
        sqlx::query(&format!(
            "CREATE TABLE {table} (LIKE public.{table} INCLUDING ALL)"
        ))
        .execute(&mut *fixture)
        .await
        .unwrap();
    }
    let people = ["admin", "member", "guest", "outsider"];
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
         SELECT name,name,'timeline-fixture-' || name,now() + interval '1 hour'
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
         (gen_random_uuid(),$1,'admin','Admin','person','admin'),
         ($3,$1,'member','Member','person','member'),
         (gen_random_uuid(),$1,'guest','Guest','person','guest'),
         (gen_random_uuid(),$2,'outsider','Outsider','person','admin')",
    )
    .bind(workspace)
    .bind(outside)
    .bind(member)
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
        "INSERT INTO tasks (id,workspace_id,project_id,owner_id,number,title) VALUES
         ($1,$4,$5,$7,1,'Design'),($2,$4,$5,$7,2,'Build'),($3,$4,$6,$7,3,'Beta work')",
    )
    .bind(design)
    .bind(build)
    .bind(beta_task)
    .bind(workspace)
    .bind(alpha)
    .bind(beta)
    .bind(member)
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO task_plans (id,workspace_id,start_date,duration_days) VALUES
         ($1,$4,DATE '2027-01-04',5),($2,$4,DATE '2027-01-11',3),($3,$4,DATE '2027-02-01',2)",
    )
    .bind(design)
    .bind(build)
    .bind(beta_task)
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
    sqlx::query(
        "INSERT INTO task_dependencies (id,workspace_id,predecessor_task_id,successor_task_id) VALUES
         ($1,$3,$4,$5),($2,$3,$5,$6)",
    )
    .bind(inside_link)
    .bind(across_link)
    .bind(workspace)
    .bind(design)
    .bind(build)
    .bind(beta_task)
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO project_phases (id,workspace_id,project_id,name,position,start_date,end_date)
         VALUES ($1,$2,$3,'Discovery',0,DATE '2026-12-28',DATE '2027-01-08')",
    )
    .bind(phase)
    .bind(workspace)
    .bind(alpha)
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO teams (id,workspace_id,name,archived_at) VALUES
         ($1,$3,'Core',NULL),($2,$3,'Retired',now())",
    )
    .bind(core)
    .bind(retired_team)
    .bind(workspace)
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO project_teams (workspace_id,project_id,team_id) VALUES ($1,$2,$4),($1,$3,$4)",
    )
    .bind(workspace)
    .bind(alpha)
    .bind(old_project)
    .bind(core)
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO collections (id,workspace_id,kind,name,parent_id,archived_at) VALUES
         ($1,$4,'initiative','Program',NULL,NULL),
         ($2,$4,'initiative','Wave',$1,NULL),
         ($3,$4,'initiative','Shelved',$1,now())",
    )
    .bind(program)
    .bind(wave)
    .bind(retired_collection)
    .bind(workspace)
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO collection_projects (workspace_id,collection_id,project_id) VALUES
         ($1,$2,$5),($1,$3,$6),($1,$4,$7),($1,$3,$5)",
    )
    .bind(workspace)
    .bind(program)
    .bind(wave)
    .bind(retired_collection)
    .bind(alpha)
    .bind(beta)
    .bind(foreign_project)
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
        let get = |user: &'static str, query: String, status: StatusCode| {
            let app = app.clone();
            async move {
                request(
                    &app,
                    user,
                    Method::GET,
                    &format!("{BASE}?{query}"),
                    Value::Null,
                    status,
                )
                .await
            }
        };
        let projects = |ids: &[Uuid]| {
            let ids: Vec<String> = ids.iter().map(Uuid::to_string).collect();
            format!("workspaceId={workspace}&projectIds={}", ids.join(","))
        };
        let names = |timeline: &Value| -> Vec<String> {
            timeline["projects"]
                .as_array()
                .unwrap()
                .iter()
                .map(|project| project["name"].as_str().unwrap().to_owned())
                .collect()
        };

        // PT-2.1: a chosen list keeps its order and drops archived and foreign projects.
        let chosen = get(
            "member",
            projects(&[beta, foreign_project, alpha, old_project, beta]),
            StatusCode::OK,
        )
        .await;
        assert_eq!(names(&chosen), ["Beta", "Alpha"]);
        assert_eq!(
            chosen["scope"],
            json!({"kind": "projects", "id": null, "name": null})
        );
        assert_eq!(chosen["timeZone"], "Asia/Tokyo");
        assert_eq!(chosen["truncated"], false);
        assert!(!chosen.to_string().contains("Foreign"));
        let alpha_view = chosen["projects"][1].clone();
        let bar = |title: &str| -> Value {
            alpha_view["items"]
                .as_array()
                .unwrap()
                .iter()
                .find(|item| item["title"] == title)
                .cloned()
                .unwrap_or_else(|| panic!("{title} in {alpha_view}"))
        };
        assert_eq!(bar("Design")["start"], "2027-01-04");
        assert_eq!(bar("Design")["end"], "2027-01-08");
        assert_eq!(bar("Launch")["kind"], "milestone");
        assert_eq!(alpha_view["phases"][0]["name"], "Discovery");
        // Only links inside a project; the one into Beta adds nothing.
        assert_eq!(alpha_view["dependencies"].as_array().unwrap().len(), 1);
        assert_eq!(alpha_view["dependencies"][0]["id"], json!(inside_link));
        assert!(!chosen.to_string().contains(&across_link.to_string()));
        assert_eq!(chosen["start"], "2026-12-28");
        assert_eq!(chosen["end"], "2027-02-02");

        // Guests read a list of projects, as each project's timeline, but no team or collection.
        let guest = get("guest", projects(&[alpha]), StatusCode::OK).await;
        assert_eq!(names(&guest), ["Alpha"]);
        get(
            "guest",
            format!("workspaceId={workspace}&teamId={core}"),
            StatusCode::FORBIDDEN,
        )
        .await;
        get(
            "guest",
            format!("workspaceId={workspace}&collectionId={program}"),
            StatusCode::FORBIDDEN,
        )
        .await;

        // Another organization's member learns nothing.
        get("outsider", projects(&[alpha]), StatusCode::NOT_FOUND).await;
        let own = get(
            "outsider",
            format!("workspaceId={outside}&projectIds={alpha}"),
            StatusCode::OK,
        )
        .await;
        assert_eq!(names(&own), Vec::<String>::new());
        assert_eq!(own["start"], Value::Null);
        get(
            "outsider",
            format!("workspaceId={outside}&teamId={core}"),
            StatusCode::NOT_FOUND,
        )
        .await;

        // A team: its active projects; an archived team is not offered.
        let team = get(
            "member",
            format!("workspaceId={workspace}&teamId={core}"),
            StatusCode::OK,
        )
        .await;
        assert_eq!(names(&team), ["Alpha"]);
        assert_eq!(
            team["scope"],
            json!({"kind": "team", "id": core, "name": "Core"})
        );
        get(
            "member",
            format!("workspaceId={workspace}&teamId={retired_team}"),
            StatusCode::NOT_FOUND,
        )
        .await;

        // A collection: its projects and those of active collections inside it, once each.
        let collection = get(
            "admin",
            format!("workspaceId={workspace}&collectionId={program}"),
            StatusCode::OK,
        )
        .await;
        assert_eq!(names(&collection), ["Alpha", "Beta"]);
        assert_eq!(collection["scope"]["name"], "Program");
        let inner = get(
            "member",
            format!("workspaceId={workspace}&collectionId={wave}"),
            StatusCode::OK,
        )
        .await;
        assert_eq!(names(&inner), ["Alpha", "Beta"]);
        get(
            "member",
            format!("workspaceId={workspace}&collectionId={retired_collection}"),
            StatusCode::NOT_FOUND,
        )
        .await;

        // Exactly one selection, at most 50 projects, well-formed ids.
        let many: Vec<Uuid> = (0..51).map(|_| Uuid::new_v4()).collect();
        for query in [
            format!("workspaceId={workspace}"),
            format!("workspaceId={workspace}&teamId={core}&collectionId={program}"),
            format!("workspaceId={workspace}&projectIds={alpha}&teamId={core}"),
            format!("workspaceId={workspace}&projectIds="),
            format!("workspaceId={workspace}&projectIds=nope"),
            format!("workspaceId={workspace}&teamId={core}&extra=1"),
            format!("projectIds={alpha}"),
            projects(&many),
        ] {
            get("admin", query, StatusCode::BAD_REQUEST).await;
        }

        // PT-2.2: read-only and live — a moved plan shows at once.
        request(
            &app,
            "admin",
            Method::POST,
            BASE,
            json!({}),
            StatusCode::METHOD_NOT_ALLOWED,
        )
        .await;
        sqlx::query(&format!(
            "UPDATE {test_schema}.task_plans SET start_date = DATE '2027-01-06' WHERE id = $1"
        ))
        .bind(design)
        .execute(&test_pool)
        .await
        .unwrap();
        let moved = get("member", projects(&[alpha]), StatusCode::OK).await;
        let design_bar = moved["projects"][0]["items"]
            .as_array()
            .unwrap()
            .iter()
            .find(|item| item["title"] == "Design")
            .cloned()
            .unwrap();
        assert_eq!(design_bar["start"], "2027-01-06");
    })
    .await;
    sqlx::raw_sql(&format!("DROP SCHEMA {schema} CASCADE"))
        .execute(&pool)
        .await
        .unwrap();
    result.unwrap();
}
