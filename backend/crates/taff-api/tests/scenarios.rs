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

const FIXTURE_SECRET: &str = "taff-scenarios-fixture-secret-not-for-production";
const ORIGIN: &str = "http://localhost:3000";
const BASE: &str = "/api/scenarios";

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
async fn scenarios_compare_without_writing_the_live_plan() {
    let Ok(database) = std::env::var("TEST_DATABASE_URL") else {
        assert!(
            std::env::var_os("TAFF_REQUIRE_SQL_PARITY").is_none(),
            "scenarios integration requires TEST_DATABASE_URL"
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
        "scenarios integration requires a loopback _test database"
    );
    let pool = PgPool::connect_with(options).await.unwrap();
    let schema = format!("scenarios_{}", Uuid::new_v4().simple());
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
        "scenarios",
        "scenario_changes",
        "agent_tokens",
        "agent_token_workspaces",
        "agent_profiles",
        "agent_permissions",
        "activity",
    ] {
        sqlx::query(&format!(
            "CREATE TABLE {table} (LIKE public.{table} INCLUDING ALL)"
        ))
        .execute(&mut *fixture)
        .await
        .unwrap();
    }
    // The keys migration 0062 relies on.
    sqlx::raw_sql(
        "ALTER TABLE scenarios ADD FOREIGN KEY (workspace_id, project_id)
           REFERENCES projects (workspace_id, id) ON DELETE CASCADE;
         ALTER TABLE scenario_changes ADD FOREIGN KEY (workspace_id, scenario_id)
           REFERENCES scenarios (workspace_id, id) ON DELETE CASCADE;
         CREATE TRIGGER scenarios_audit_change AFTER INSERT OR UPDATE OR DELETE
           ON scenarios FOR EACH ROW EXECUTE FUNCTION public.taff_audit_change();",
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
    let agent_id = Uuid::new_v4();
    let token_id = Uuid::new_v4();
    sqlx::query("INSERT INTO members (id,workspace_id,name,kind) VALUES ($1,$2,'Planner','agent')")
        .bind(agent_id)
        .bind(workspace)
        .execute(&mut *fixture)
        .await
        .unwrap();
    sqlx::query("INSERT INTO agent_tokens (id,workspace_id,member_id,created_by,name,hash,prefix,scopes) VALUES ($1,$2,$3,$4,'test',$1::uuid::text,'test',ARRAY['tasks:read'])")
    .bind(token_id).bind(workspace).bind(agent_id).bind(admin).execute(&mut *fixture).await.unwrap();
    sqlx::query("INSERT INTO agent_token_workspaces(token_id,workspace_id,member_id,granted_by,scopes) VALUES ($1,$2,$3,$4,ARRAY['tasks:read'])")
    .bind(token_id).bind(workspace).bind(agent_id).bind(admin).execute(&mut *fixture).await.unwrap();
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
        let changes=json!([
            {"kind":"task","taskId":design,"startDate":"2027-01-11","durationDays":5},
            {"kind":"dependency","from":design,"to":build,"remove":false}
        ]);
        let save=json!({"projectId":alpha,"name":" Alternative ","changes":changes});
        let list=format!("{BASE}?projectId={alpha}");
        for (user,status) in [("guest",StatusCode::FORBIDDEN),("member",StatusCode::FORBIDDEN),("outsider",StatusCode::NOT_FOUND)]{
            request(&app,user,Method::POST,BASE,save.clone(),status).await;
            request(&app,user,Method::GET,&list,Value::Null,status).await;
        }
        let created=request(&app,"lead",Method::POST,BASE,save.clone(),StatusCode::CREATED).await;
        assert_eq!(created["name"],"Alternative");
        assert_eq!(created["changes"],changes);
        let one=format!("{BASE}/{}",id(&created));
        let comparison=format!("{one}/comparison");
        assert_eq!(request(&app,"lead",Method::GET,&one,Value::Null,StatusCode::OK).await,created);
        let read=request(&app,"lead",Method::GET,&list,Value::Null,StatusCode::OK).await;
        assert_eq!(read["scenarios"][0],created);
        assert_eq!(read["members"].as_array().unwrap().len(),1);
        let limited=request(&app,"lead",Method::GET,&comparison,Value::Null,StatusCode::OK).await;
        assert!(!limited.to_string().contains(&member.to_string()));
        let full=request(&app,"admin",Method::GET,&comparison,Value::Null,StatusCode::OK).await;
        assert_eq!(full["live"]["finishDate"],"2027-01-13");
        assert_eq!(full["proposed"]["finishDate"],"2027-01-18");
        assert_eq!(full["proposed"]["criticalPath"],json!([design,build]));
        assert_eq!(full["proposed"]["weeklyLoad"][0]["memberId"],json!(member));
        let db=Db::connect(scoped.as_str()).await.unwrap();
        let principal=taff_domain::AgentPrincipal{token_id,member_id:agent_id,workspace_id:workspace.to_string(),scopes:vec![]};
        let agent=db.resolve_agent_workspace(&principal,None).await.unwrap();
        let view=db.agent_scenarios(&agent,alpha).await.unwrap();
        assert_eq!(view["scenarios"][0]["comparison"]["proposed"]["criticalPath"],json!([design,build]));
        assert!(!view.to_string().contains("weeklyLoad"));
        assert!(!view.to_string().contains(&member.to_string()));
        assert!(db.agent_scenarios(&agent,foreign_project).await.is_err());
        sqlx::query(&format!("UPDATE {test_schema}.agent_token_workspaces SET revoked_at=now() WHERE token_id=$1")).bind(token_id).execute(&test_pool).await.unwrap();
        assert!(db.agent_scenarios(&agent,alpha).await.is_err());
        let update=json!({"name":"Revised","changes":[changes[0].clone()],"version":1});
        let revised=request(&app,"lead",Method::PATCH,&one,update.clone(),StatusCode::OK).await;
        assert_eq!(revised["version"],2);
        request(&app,"lead",Method::PATCH,&one,update.clone(),StatusCode::CONFLICT).await;
        let mut invalid=save.clone();
        invalid["changes"][0]["taskId"]=json!(Uuid::new_v4());
        request(&app,"admin",Method::POST,BASE,invalid,StatusCode::BAD_REQUEST).await;
        let live: (String,i64)=sqlx::query_as(&format!("SELECT start_date::text,(SELECT count(*) FROM {test_schema}.task_dependencies) FROM {test_schema}.task_plans WHERE id=$1"))
            .bind(design).fetch_one(&test_pool).await.unwrap();
        assert_eq!(live,("2027-01-04".to_string(),0));
        let audit:i64=sqlx::query_scalar(&format!("SELECT count(*) FROM {test_schema}.activity WHERE action LIKE 'scenarios.%'"))
            .fetch_one(&test_pool).await.unwrap();
        assert_eq!(audit,2);
        sqlx::query(&format!("UPDATE {test_schema}.projects SET lead_id=NULL WHERE id=$1")).bind(alpha).execute(&test_pool).await.unwrap();
        for path in [&one,&list,&comparison]{
            request(&app,"lead",Method::GET,path,Value::Null,StatusCode::FORBIDDEN).await;
        }
        request(&app,"lead",Method::POST,BASE,save,StatusCode::FORBIDDEN).await;
        request(&app,"lead",Method::PATCH,&one,update,StatusCode::FORBIDDEN).await;
    })
    .await;
    sqlx::raw_sql(&format!("DROP SCHEMA {schema} CASCADE"))
        .execute(&pool)
        .await
        .unwrap();
    result.unwrap();
}
