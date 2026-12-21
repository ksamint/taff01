use serde_json::json;
use sqlx::{PgPool, postgres::PgConnectOptions};
use taff_db::{Db, agent_operations::SaveOperations};
use taff_domain::CoreError;
use uuid::Uuid;

#[tokio::test]
async fn revisions_require_current_authority_and_explicit_model_consent() {
    let Ok(database) = std::env::var("TEST_DATABASE_URL") else {
        assert!(std::env::var_os("TAFF_REQUIRE_SQL_PARITY").is_none());
        return;
    };
    let options: PgConnectOptions = database.parse().expect("valid test database");
    assert!(
        matches!(
            options.get_host(),
            "localhost" | "127.0.0.1" | "::1" | "[::1]"
        ) && options.get_socket().is_none()
            && options.get_database().is_some_and(|d| d.ends_with("_test"))
    );
    let pool = PgPool::connect_with(options).await.unwrap();
    let schema = format!("operations_{}", Uuid::new_v4().simple());
    let [workspace, other, agent] = std::array::from_fn(|_| Uuid::new_v4());
    let mut fixture = pool.begin().await.unwrap();
    sqlx::raw_sql(&format!(
        "CREATE SCHEMA {schema}; SET LOCAL search_path TO {schema}"
    ))
    .execute(&mut *fixture)
    .await
    .unwrap();
    for table in [
        "workspaces",
        "members",
        "users",
        "activity",
        "agent_policy_revisions",
        "model_registry_revisions",
    ] {
        sqlx::query(&format!(
            "CREATE TABLE {table} (LIKE public.{table} INCLUDING ALL)"
        ))
        .execute(&mut *fixture)
        .await
        .unwrap();
        if table.ends_with("_revisions") {
            sqlx::query(&format!("CREATE TRIGGER {table}_audit_change AFTER INSERT OR UPDATE OR DELETE ON {table} FOR EACH ROW EXECUTE FUNCTION public.taff_audit_change()")).execute(&mut *fixture).await.unwrap();
        }
    }
    sqlx::query("INSERT INTO workspaces(id,name) VALUES ($1,'Demo'),($2,'Other')")
        .bind(workspace)
        .bind(other)
        .execute(&mut *fixture)
        .await
        .unwrap();
    sqlx::query("INSERT INTO users(id,name,email,system_admin) VALUES ('root','Root','root@example.test',true),('admin','Admin','admin@example.test',false)").execute(&mut *fixture).await.unwrap();
    sqlx::query(
        "INSERT INTO members(id,workspace_id,user_id,name,kind,role) VALUES
    (gen_random_uuid(),$1,'root','Root','person','admin'),
    (gen_random_uuid(),$1,'admin','Admin','person','admin'),
    (gen_random_uuid(),$1,'member','Member','person','member'),
    (gen_random_uuid(),$1,'guest','Guest','person','guest'),
    ($2,$1,null,'Analyst','agent','member')",
    )
    .bind(workspace)
    .bind(agent)
    .execute(&mut *fixture)
    .await
    .unwrap();
    fixture.commit().await.unwrap();
    let mut scoped: url::Url = database.parse().unwrap();
    scoped
        .query_pairs_mut()
        .append_pair("options[search_path]", &schema);
    let fixture_pool = pool.clone();
    let target = schema.clone();
    let result = tokio::spawn(async move {
        let db = Db::connect(scoped.as_str()).await.unwrap();
        let initial=serde_json::to_value(db.operations("admin",workspace).await.unwrap()).unwrap();
        assert_eq!(initial["policy"]["hold"],true);
        assert_eq!(initial["version"],0);
        assert!(db.operations("root",other).await.is_err());
        let policy=json!({"hold":false,"restricted":false,"budgetMicros":3000,"grants":[{"providerId":"demo","enabled":true,"categories":["aggregates"]}],
        "executors":[{"id":"local","kind":"managed","name":"Job","enabled":true}],
        "definitions":[{"agentId":agent,"executorIds":["local"],"tools":["projects.scenarios.list"],"trigger":"assignment","condition":"","instructions":"Analyse totals","budgetMicros":2000,"providerId":"demo"}],"handoffs":[]});
        let input=json!({"workspaceId":workspace,"version":0,"registryVersion":0,"policy":policy,"providers":[{"id":"demo","enabled":true,"model":"first","name":"Example"}]});
        let parse=|value:&serde_json::Value| -> SaveOperations {serde_json::from_value(value.clone()).unwrap()};
        let preview=|category:&str|serde_json::from_value(json!({"workspaceId":workspace,"version":1,"registryVersion":1,"agentId":agent,"executorIds":["local"],"category":category})).unwrap();
        for user in ["guest","member","outsider"]{
            assert!(db.operations(user,workspace).await.is_err());
            assert!(db.preview_operations(user,preview("task")).await.is_err());
            assert!(db.save_operations(user,parse(&input)).await.is_err());
        }
        assert!(matches!(db.save_operations("admin",parse(&input)).await,Err(CoreError::Forbidden)));
        let mut invalid=input.clone();
        invalid["policy"]["definitions"][0]["tools"]=json!(["internal.unknown"]);
        assert!(matches!(db.save_operations("root",parse(&invalid)).await,Err(CoreError::InvalidInput)));
        let mut cycle=input.clone();
        cycle["policy"]["handoffs"]=json!([{"from":agent,"to":agent}]);
        assert!(matches!(db.save_operations("root",parse(&cycle)).await,Err(CoreError::InvalidInput)));
        let (a,b)=tokio::join!(db.save_operations("root",parse(&input)), db.save_operations("root",parse(&input)));
        assert!(matches!((a,b),(Ok(_),Err(CoreError::Conflict))|(Err(CoreError::Conflict),Ok(_))));
        let view=db.preview_operations("admin",preview("aggregates")).await.unwrap();
        let view=serde_json::to_value(view).unwrap(); assert_eq!(view["restricted"],true);assert_eq!(view["blocked"],false);
        assert_eq!(view["budgetMicros"],2000);
        assert_eq!(serde_json::to_value(db.preview_operations("admin",preview("attachments")).await.unwrap()).unwrap()["reason"],"noEligible");
        let sample=serde_json::from_value(json!({"workspaceId":workspace,"version":1,"registryVersion":1,"agentId":agent,"executorIds":[],"category":"aggregates","event":"label","value":"priority"})).unwrap();
        let mismatch=serde_json::to_value(db.preview_operations("admin", sample).await.unwrap()).unwrap();
        assert_eq!(mismatch["reason"],"eventMismatch");
        assert_eq!(mismatch["eligible"],json!([]));
        let mut replacement=input;
        replacement["version"]=json!(1);
        replacement["registryVersion"]=json!(1);
        replacement["providers"][0]["model"]=json!("second");
        assert!(matches!(db.save_operations("root",parse(&replacement)).await,Err(CoreError::InvalidInput)));
        replacement.as_object_mut().unwrap().remove("providers");
        replacement["policy"]["definitions"][0]["instructions"]=json!("Updated");
        db.save_operations("admin",parse(&replacement)).await.unwrap();
        let history=serde_json::to_value(db.revisions("admin",workspace,agent,2).await.unwrap()).unwrap();
        assert_eq!(history,json!([{"version":1,"instructions":"Analyse totals","deliverable":""}]));
        assert!(db.revisions("admin",workspace,other,2).await.is_err());
        sqlx::query(&format!("UPDATE {target}.members SET role='member' WHERE user_id='admin'")).execute(&fixture_pool).await.unwrap();
        assert!(db.save_operations("admin",parse(&replacement)).await.is_err());
        assert!(db.preview_operations("admin",preview("aggregates")).await.is_err());
        assert!(db.operations("admin",workspace).await.is_err());
        assert!(db.revisions("admin",workspace,agent,2).await.is_err());
        let audits:i64=sqlx::query_scalar(&format!("SELECT count(*) FROM {target}.activity WHERE action LIKE '%revisions.%'")).fetch_one(&fixture_pool).await.unwrap();
        assert_eq!(audits,3);
    }).await;
    sqlx::raw_sql(&format!("DROP SCHEMA {schema} CASCADE"))
        .execute(&pool)
        .await
        .unwrap();
    result.unwrap();
}
