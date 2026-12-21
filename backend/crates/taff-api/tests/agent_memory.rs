// Spec docs/spec/agent-access.md AM-1 (plan 0006 G1): people propose memory
// notes for an agent; only its supervisor or an admin approves, edits or
// forgets them; a proposer may withdraw an unapproved note.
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

const FIXTURE_SECRET: &str = "taff-agent-memory-fixture-secret-not-for-production";
const ORIGIN: &str = "http://localhost:3000";
const BASE: &str = "/api/agent-memory";

async fn request(
    app: &Router,
    identity: (&str, &str),
    method: Method,
    path: &str,
    input: Value,
    status: StatusCode,
) -> Value {
    let (user, origin) = identity;
    let token = format!("memory-fixture-{user}");
    let mut signer = Hmac::<Sha256>::new_from_slice(FIXTURE_SECRET.as_bytes()).unwrap();
    signer.update(token.as_bytes());
    let signature = STANDARD.encode(signer.finalize().into_bytes());
    let request = Request::builder()
        .method(method.clone())
        .uri(path)
        .header(header::ORIGIN, origin)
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
    let body = to_bytes(response.into_body(), 1 << 16).await.unwrap();
    assert_eq!(actual, status, "{user} {method} {path}: {body:?}");
    if body.is_empty() {
        Value::Null
    } else {
        serde_json::from_slice(&body).unwrap()
    }
}

#[tokio::test]
async fn memory_notes_wait_for_the_supervisor_or_an_admin() {
    let Ok(database) = std::env::var("TEST_DATABASE_URL") else {
        assert!(
            std::env::var_os("TAFF_REQUIRE_SQL_PARITY").is_none(),
            "agent memory integration requires TEST_DATABASE_URL"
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
        "agent memory integration requires a loopback _test database"
    );
    let pool = PgPool::connect_with(options).await.unwrap();
    let schema = format!("memory_{}", Uuid::new_v4().simple());
    let [workspace, outside, agent, supervisor, member] = std::array::from_fn(|_| Uuid::new_v4());
    let mut fixture = pool.begin().await.unwrap();
    sqlx::raw_sql(&format!(
        "CREATE SCHEMA {schema}; SET LOCAL search_path TO {schema}"
    ))
    .execute(&mut *fixture)
    .await
    .unwrap();
    for table in [
        "sessions",
        "workspaces",
        "members",
        "agent_profiles",
        "agent_memories",
        "agent_memory_proposals",
        "agent_policy_revisions",
        "task_execution_policy_drafts",
        "tasks",
        "runs",
        "run_artifacts",
        "review_checks",
        "review_items",
        "inbox_items",
        "run_retrospectives",
        "activity",
    ] {
        sqlx::query(&format!(
            "CREATE TABLE {table} (LIKE public.{table} INCLUDING ALL)"
        ))
        .execute(&mut *fixture)
        .await
        .unwrap();
    }
    sqlx::query(
        "CREATE TRIGGER agent_memories_audit_change AFTER INSERT OR UPDATE OR DELETE
         ON agent_memories FOR EACH ROW EXECUTE FUNCTION public.taff_audit_change()",
    )
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO sessions (id,user_id,token,expires_at)
         SELECT name,name,'memory-fixture-' || name,now() + interval '1 hour'
         FROM unnest(ARRAY['admin','supervisor','member','guest','outsider']) AS users(name)",
    )
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query("INSERT INTO workspaces (id,name) VALUES ($1,'Memory'),($2,'Outside')")
        .bind(workspace)
        .bind(outside)
        .execute(&mut *fixture)
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO members (id,workspace_id,user_id,name,kind,role) VALUES
         (gen_random_uuid(),$1,'admin','Admin','person','admin'),
         ($3,$1,'supervisor','Supervisor','person','member'),
         ($4,$1,'member','Member','person','member'),
         (gen_random_uuid(),$1,'guest','Guest','person','guest'),
         ($5,$1,NULL,'Agent','agent','member'),
         (gen_random_uuid(),$2,'outsider','Outsider','person','admin')",
    )
    .bind(workspace)
    .bind(outside)
    .bind(supervisor)
    .bind(member)
    .bind(agent)
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query("INSERT INTO agent_profiles (id,workspace_id,supervisor_id) VALUES ($1,$2,$3)")
        .bind(agent)
        .bind(workspace)
        .bind(supervisor)
        .execute(&mut *fixture)
        .await
        .unwrap();
    let [task, accepted, corrected, automatic] = std::array::from_fn(|_| Uuid::new_v4());
    sqlx::raw_sql(&format!(r#"
        CREATE TRIGGER runs_audit AFTER UPDATE ON runs FOR EACH ROW EXECUTE FUNCTION public.taff_audit_change();
        CREATE TRIGGER proposal_audit AFTER INSERT OR UPDATE ON agent_memory_proposals
          FOR EACH ROW EXECUTE FUNCTION public.taff_audit_change();
        ALTER TABLE agent_memory_proposals ADD FOREIGN KEY (memory_id) REFERENCES agent_memories(id) ON DELETE SET NULL;
        INSERT INTO tasks(workspace_id,id,number,title,owner_id,status)
            VALUES ('{workspace}','{task}',1,'Document','{member}','done');
        INSERT INTO runs(workspace_id,id,task_id,agent_id,status,summary)
            SELECT '{workspace}',id,'{task}','{agent}','completed','Private summary'
            FROM unnest(ARRAY['{accepted}','{automatic}','{corrected}']::uuid[]) id;
        INSERT INTO run_artifacts(workspace_id,run_id,content,mime_type,name)
            SELECT workspace_id,id,'Private content','text/plain','Draft' FROM runs;
        INSERT INTO review_checks(workspace_id,id,matches_description,verifiable,within_permissions)
            SELECT workspace_id,id,id<>'{automatic}',id<>'{automatic}',id<>'{automatic}' FROM runs;
        INSERT INTO review_items(workspace_id,run_id,artifact_id,decision,reviewed_by)
            SELECT workspace_id,run_id,id,'request_changes','{member}' FROM run_artifacts WHERE run_id='{corrected}';
        SELECT set_config('taff.actor_id','member',true);
        UPDATE runs SET version=2 WHERE id='{corrected}';
    "#)).execute(&mut *fixture).await.unwrap();
    fixture.commit().await.unwrap();
    sqlx::raw_sql(&format!(r#"
        SET LOCAL search_path TO {schema};
        SELECT set_config('taff.actor_id','member',true);
        INSERT INTO review_items(workspace_id,run_id,artifact_id,decision,reviewed_by)
            SELECT workspace_id,run_id,id,'approve','{member}' FROM run_artifacts WHERE run_id<>'{automatic}';
        INSERT INTO inbox_items(workspace_id,member_id,title,kind,run_id)
            VALUES ('{workspace}','{member}','Document','done','{automatic}');
        UPDATE runs SET version=version+1;
        INSERT INTO agent_policy_revisions (workspace_id,version,policy,created_by)
          VALUES ('{workspace}',1,'{{"restricted":false}}','{member}');
    "#)).execute(&pool).await.unwrap();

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
        let [admin, boss, person, guest, outsider] =
            ["admin", "supervisor", "member", "guest", "outsider"].map(|user| (user, ORIGIN));
        let list = format!("{BASE}?agentId={agent}");
        let note = |body: &str| json!({"agentId": agent, "body": body});

        // A member proposes; the note waits.
        let proposed = request(
            &app,
            person,
            Method::POST,
            BASE,
            note(" Prefers short PRs "),
            StatusCode::CREATED,
        )
        .await;
        assert_eq!(proposed["status"], "proposed");
        assert_eq!(proposed["body"], " Prefers short PRs ");
        assert_eq!(proposed["proposedBy"], json!(member));
        assert_eq!(proposed["approvedBy"], Value::Null);
        // Guests, other organizations, foreign origins and bad bodies cannot add one.
        request(
            &app,
            guest,
            Method::POST,
            BASE,
            note("Guest"),
            StatusCode::FORBIDDEN,
        )
        .await;
        request(
            &app,
            outsider,
            Method::POST,
            BASE,
            note("Outsider"),
            StatusCode::NOT_FOUND,
        )
        .await;
        request(
            &app,
            ("member", "https://foreign.invalid"),
            Method::POST,
            BASE,
            note("Foreign"),
            StatusCode::FORBIDDEN,
        )
        .await;
        for invalid in [
            note(" \u{feff} "),
            note("A\0B"),
            note(&"界".repeat(501)),
            json!({"agentId": agent}),
        ] {
            request(
                &app,
                person,
                Method::POST,
                BASE,
                invalid,
                StatusCode::BAD_REQUEST,
            )
            .await;
        }
        request(
            &app,
            admin,
            Method::POST,
            BASE,
            json!({"agentId": supervisor, "body": "Not an agent"}),
            StatusCode::NOT_FOUND,
        )
        .await;

        // Only the supervisor or an admin approves.
        let approve = format!("{BASE}/{}/approve", proposed["id"].as_str().unwrap());
        for identity in [person, guest] {
            request(
                &app,
                identity,
                Method::POST,
                &approve,
                Value::Null,
                StatusCode::FORBIDDEN,
            )
            .await;
        }
        request(
            &app,
            outsider,
            Method::POST,
            &approve,
            Value::Null,
            StatusCode::NOT_FOUND,
        )
        .await;
        let approved = request(
            &app,
            boss,
            Method::POST,
            &approve,
            Value::Null,
            StatusCode::OK,
        )
        .await;
        assert_eq!(approved["status"], "approved");
        assert_eq!(approved["approvedBy"], json!(supervisor));

        // A note from someone who may decide is saved approved.
        let direct = request(
            &app,
            admin,
            Method::POST,
            BASE,
            note("Uses the staging database"),
            StatusCode::CREATED,
        )
        .await;
        assert_eq!(direct["status"], "approved");

        // Everyone in the organization reads every note; others cannot.
        let seen = request(&app, guest, Method::GET, &list, Value::Null, StatusCode::OK).await;
        assert_eq!(seen.as_array().unwrap().len(), 2);
        request(
            &app,
            outsider,
            Method::GET,
            &list,
            Value::Null,
            StatusCode::NOT_FOUND,
        )
        .await;

        // Editing is the supervisor's or an admin's, and counts as their approval.
        let path = format!("{BASE}/{}", proposed["id"].as_str().unwrap());
        request(
            &app,
            person,
            Method::PATCH,
            &path,
            json!({"body":"Changed"}),
            StatusCode::FORBIDDEN,
        )
        .await;
        let edited = request(
            &app,
            admin,
            Method::PATCH,
            &path,
            json!({"body":"Prefers PRs under 300 lines"}),
            StatusCode::OK,
        )
        .await;
        assert_eq!(edited["body"], "Prefers PRs under 300 lines");
        assert_eq!(edited["status"], "approved");

        // A proposer withdraws only while the note waits; approved notes are the supervisor's to forget.
        let waiting = request(
            &app,
            person,
            Method::POST,
            BASE,
            note("Withdraw me"),
            StatusCode::CREATED,
        )
        .await;
        let waiting_path = format!("{BASE}/{}", waiting["id"].as_str().unwrap());
        request(
            &app,
            guest,
            Method::DELETE,
            &waiting_path,
            Value::Null,
            StatusCode::FORBIDDEN,
        )
        .await;
        request(
            &app,
            person,
            Method::DELETE,
            &waiting_path,
            Value::Null,
            StatusCode::NO_CONTENT,
        )
        .await;
        request(
            &app,
            person,
            Method::DELETE,
            &path,
            Value::Null,
            StatusCode::FORBIDDEN,
        )
        .await;
        request(
            &app,
            boss,
            Method::DELETE,
            &path,
            Value::Null,
            StatusCode::NO_CONTENT,
        )
        .await;
        request(
            &app,
            boss,
            Method::DELETE,
            &path,
            Value::Null,
            StatusCode::NOT_FOUND,
        )
        .await;

        // Event wakeup is replayable. A spoofed automatic run id cannot
        // convert an old automatic completion into review evidence.
        let queue = format!("{BASE}/proposals");
        let query = format!("{queue}?agentId={agent}");
        let scan = json!({"agentId":agent});
        let db = Db::connect(scoped.as_str()).await.unwrap();
        let listener = tokio::spawn(async move { db.listen_for_memory_proposals().await });
        for _ in 0..100 {
            sqlx::query("SELECT pg_notify('taff_changes',json_build_object('action','runs.update','resourceId',id)::text)
                FROM unnest($1::uuid[]) id")
                .bind(vec![automatic,accepted]).execute(&test_pool).await.unwrap();
            if !request(&app,boss,Method::GET,&query,Value::Null,StatusCode::OK).await.as_array().unwrap().is_empty() {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        }
        listener.abort();
        let rows = request(&app,boss,Method::GET,&query,Value::Null,StatusCode::OK).await;
        assert_eq!(rows.as_array().unwrap().len(),1);
        assert_eq!(rows[0]["runId"],json!(accepted));
        assert_eq!(rows[0]["runVersion"],2);
        assert_eq!(rows[0]["signal"],"accepted");
        assert_eq!(rows[0]["status"],"pending");
        let decision = format!("{queue}/{}/decision",rows[0]["id"].as_str().unwrap());
        let approve = json!({"decision":"approve","body":"Check the deliverables."});
        for identity in [person,guest,outsider] {
            let denied = if identity == outsider { StatusCode::NOT_FOUND } else { StatusCode::FORBIDDEN };
            request(&app,identity,Method::GET,&query,Value::Null,denied).await;
            request(&app,identity,Method::POST,&queue,scan.clone(),denied).await;
            request(&app,identity,Method::POST,&decision,approve.clone(),denied).await;
        }
        sqlx::query(&format!("INSERT INTO {test_schema}.task_execution_policy_drafts
            (workspace_id,task_id,task_version,owner_id,agent_id,policy_version,registry_version,version,executor_ids)
            VALUES ('{workspace}','{task}',1,'{member}','{agent}',1,0,1,ARRAY['local'])")).execute(&test_pool).await.unwrap();
        assert_eq!(request(&app,boss,Method::POST,&queue,scan.clone(),StatusCode::OK).await,json!([]));
        request(&app,boss,Method::POST,&decision,approve.clone(),StatusCode::CONFLICT).await;
        sqlx::query(&format!("DELETE FROM {test_schema}.task_execution_policy_drafts WHERE task_id='{task}'")).execute(&test_pool).await.unwrap();
        let rows = request(&app,boss,Method::POST,&queue,scan.clone(),StatusCode::OK).await;
        assert_eq!(rows.as_array().unwrap().len(),2);
        assert!(!rows.to_string().contains("Private"));
        let amended = rows.as_array().unwrap().iter().find(|p| p["signal"]=="corrected").unwrap();
        assert_eq!(amended["runId"],json!(corrected));
        assert_eq!(amended["runVersion"],3);
        let second = format!("{queue}/{}/decision",amended["id"].as_str().unwrap());
        assert_eq!(request(&app,admin,Method::POST,&queue,scan.clone(),StatusCode::OK).await,rows);
        for invalid in [json!({"decision":"approve","body":" "}),json!({"decision":"reject","body":"text"})] {
            request(&app,boss,Method::POST,&decision,invalid,StatusCode::BAD_REQUEST).await;
        }
        let visible = request(&app,boss,Method::GET,&list,Value::Null,StatusCode::OK).await;
        assert!(visible.as_array().unwrap().iter().all(|n| n["body"]!=rows[0]["body"] && n["body"]!=rows[1]["body"]));
        sqlx::query(&format!("UPDATE {test_schema}.tasks SET archived_at=now()")).execute(&test_pool).await.unwrap();
        assert_eq!(request(&app,admin,Method::GET,&query,Value::Null,StatusCode::OK).await,json!([]));
        request(&app,admin,Method::POST,&decision,approve.clone(),StatusCode::CONFLICT).await;
        sqlx::query(&format!("UPDATE {test_schema}.tasks SET archived_at=NULL")).execute(&test_pool).await.unwrap();
        let approved = request(&app,boss,Method::POST,&decision,approve.clone(),StatusCode::OK).await;
        assert_eq!(approved["status"],"approved");
        assert_eq!(approved["duplicate"],false);
        assert_eq!(approved["decidedBy"],json!(supervisor));
        assert!(request(&app,boss,Method::GET,&list,Value::Null,StatusCode::OK).await
            .as_array().unwrap().iter().any(|n| n["id"]==approved["memoryId"] && n["body"]==approve["body"]));
        request(&app,boss,Method::POST,&decision,approve.clone(),StatusCode::CONFLICT).await;

        // A supervisor who loses the agent loses the authority.
        let later = request(
            &app,
            person,
            Method::POST,
            BASE,
            note("After the change"),
            StatusCode::CREATED,
        )
        .await;
        sqlx::query(&format!(
            "UPDATE {test_schema}.agent_profiles SET supervisor_id = NULL WHERE id = $1"
        ))
        .bind(agent)
        .execute(&test_pool)
        .await
        .unwrap();
        let later_approve = format!("{BASE}/{}/approve", later["id"].as_str().unwrap());
        request(&app,boss,Method::GET,&query,Value::Null,StatusCode::FORBIDDEN).await;
        request(&app,boss,Method::POST,&queue,scan,StatusCode::FORBIDDEN).await;
        request(&app,boss,Method::POST,&second,approve.clone(),StatusCode::FORBIDDEN).await;
        let reused = request(&app,admin,Method::POST,&second,approve,StatusCode::OK).await;
        assert_eq!(reused["duplicate"],true);
        assert_eq!(reused["memoryId"],approved["memoryId"]);
        let forget = format!("{BASE}/{}",approved["memoryId"].as_str().unwrap());
        request(&app,admin,Method::DELETE,&forget,Value::Null,StatusCode::NO_CONTENT).await;
        let remaining = request(&app,admin,Method::GET,&query,Value::Null,StatusCode::OK).await;
        assert!(remaining.as_array().unwrap().iter().all(|p| p["memoryId"].is_null()));
        assert!(!remaining.to_string().contains("Check the deliverables."));
        sqlx::query(&format!("INSERT INTO {test_schema}.agent_policy_revisions (workspace_id,version,policy,created_by)
            VALUES ('{workspace}',2,'{{\"restricted\":true}}','{member}'),('{workspace}',3,'{{\"restricted\":false}}','{member}')"))
            .execute(&test_pool).await.unwrap();
        assert_eq!(request(&app,admin,Method::GET,&query,Value::Null,StatusCode::OK).await,json!([]));
        request(
            &app,
            boss,
            Method::POST,
            &later_approve,
            Value::Null,
            StatusCode::FORBIDDEN,
        )
        .await;
        request(
            &app,
            admin,
            Method::POST,
            &later_approve,
            Value::Null,
            StatusCode::OK,
        )
        .await;

        let audit: Vec<String> = sqlx::query_scalar(&format!(
            "SELECT action FROM {test_schema}.activity WHERE workspace_id=$1 ORDER BY action",
        ))
        .bind(workspace)
        .fetch_all(&test_pool)
        .await
        .unwrap();
        assert!(audit.contains(&"agent_memories.insert".to_owned()));
        assert!(audit.contains(&"agent_memories.update".to_owned()));
        assert!(audit.contains(&"agent_memories.delete".to_owned()));
        assert_eq!(audit.iter().filter(|a| *a=="agent_memory_proposals.insert").count(),2);
        assert!(audit.contains(&"agent_memory_proposals.update".to_owned()));
    })
    .await;
    sqlx::raw_sql(&format!("DROP SCHEMA {schema} CASCADE"))
        .execute(&pool)
        .await
        .unwrap();
    result.unwrap();
}
