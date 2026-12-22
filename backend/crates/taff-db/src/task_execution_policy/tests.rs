use super::*;
use serde_json::json;
use sqlx::{PgPool, postgres::PgConnectOptions};

fn selection(view: &Draft, ids: &[&str]) -> SaveDraft {
    SaveDraft {
        workspace_id: view.workspace_id,
        agent_id: view.agent_id,
        version: view.version,
        task_version: view.task_version,
        policy_version: view.policy_version,
        registry_version: view.registry_version,
        executor_ids: ids.iter().map(|id| id.to_string()).collect(),
    }
}

#[tokio::test]
async fn owner_selection_is_scoped_audited_and_fails_closed_on_revision_changes() {
    let Ok(database) = std::env::var("TEST_DATABASE_URL") else {
        assert!(
            std::env::var_os("TAFF_REQUIRE_SQL_PARITY").is_none(),
            "requires TEST_DATABASE_URL"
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
                .is_some_and(|name| name.ends_with("_test"))
    );
    let schema = format!("task_draft_{}", Uuid::new_v4().simple());
    let pool = PgPool::connect_with(options.options([("search_path", &schema)]))
        .await
        .unwrap();
    let [ws, owner, admin, agent, other, task] = std::array::from_fn(|_| Uuid::new_v4());
    let mut fixture = pool.begin().await.unwrap();
    sqlx::query(&format!("CREATE SCHEMA {schema}"))
        .execute(&mut *fixture)
        .await
        .unwrap();
    for table in [
        "workspaces",
        "members",
        "tasks",
        "agent_policy_revisions",
        "model_registry_revisions",
        "activity",
        "task_execution_policy_drafts",
    ] {
        sqlx::query(&format!(
            "CREATE TABLE {table} (LIKE public.{table} INCLUDING ALL)"
        ))
        .execute(&mut *fixture)
        .await
        .unwrap();
    }
    let policy = json!({
        "hold":false,"restricted":false,"budgetMicros":200,
        "grants":[{"providerId":"test","enabled":true,"categories":["task"]}],
        "executors":[
            {"id":"a","name":"External","kind":"external","enabled":true},
            {"id":"b","name":"Managed","kind":"managed","enabled":true},
            {"id":"c","name":"Disabled","kind":"external","enabled":false},
            {"id":"d","name":"Unassigned","kind":"external","enabled":true}
        ],
        "definitions":[{
            "agentId":agent,"instructions":"Local example","tools":[],"executorIds":["b","a","c"],
            "providerId":"test","trigger":"manual","condition":"","budgetMicros":100
        }],
        "handoffs":[],
    });
    sqlx::raw_sql(&format!(r#"
        CREATE TRIGGER drafts_audit AFTER INSERT ON task_execution_policy_drafts
          FOR EACH ROW EXECUTE FUNCTION public.taff_audit_change();
        INSERT INTO workspaces(id,name) VALUES ('{ws}','Local');
        INSERT INTO members(workspace_id,id,name,kind,user_id,role) VALUES
            ('{ws}','{agent}','Agent','agent',NULL,'member'),
            ('{ws}','{other}','Other','agent',NULL,'member'),
            ('{ws}','{owner}','Owner','person','owner','member'),
            ('{ws}','{admin}','Admin','person','admin','admin');
        INSERT INTO tasks(id,workspace_id,title,number,owner_id,worker_id) VALUES
            ('{task}','{ws}','Fixture',1,'{owner}','{agent}');
        INSERT INTO agent_policy_revisions(workspace_id,version,policy,created_by)
            VALUES ('{ws}',1,'{policy}','{admin}');
        INSERT INTO model_registry_revisions(workspace_id,version,providers,created_by)
            VALUES ('{ws}',1,'[{{"id":"test","name":"Local","enabled":true,"model":"example"}}]','{admin}');
    "#)).execute(&mut *fixture).await.unwrap();
    fixture.commit().await.unwrap();
    let db = Db { pool: pool.clone() };
    let result=tokio::spawn(async move {
        let view=db.task_execution_policy("owner",task).await.unwrap();
        assert!(view.preview_only&&!view.stale&&!view.restricted);
        assert_eq!(view.executor_ids,["b","a"]);
        assert_eq!(view.version,0);
        assert!(matches!(db.task_execution_policy("outsider",task).await,Err(CoreError::NotFound)));
        assert!(matches!(db.task_execution_policy("admin",task).await,Err(CoreError::Forbidden)));
        assert!(matches!(db.save_task_execution_policy("admin",task,selection(&view,&["a"])).await,Err(CoreError::Forbidden)));
        for ids in [&[][..],&["a","a"],&["c"],&["d"],&["unknown"]] {
            assert!(matches!(db.save_task_execution_policy("owner",task,selection(&view,ids)).await,Err(CoreError::InvalidInput)));
        }
        for wrong in ["workspace","agent","task","registry","policy"] {
            let mut input=selection(&view,&["b"]);
            match wrong {
                "workspace"=>input.workspace_id=Uuid::new_v4(),
                "agent"=>input.agent_id=other,
                "task"=>input.task_version+=1,
                "registry"=>input.registry_version+=1,
                _=>input.policy_version+=1,
            }
            assert!(matches!(db.save_task_execution_policy("owner",task,input).await,Err(CoreError::Conflict)));
        }
        let (first,second)=tokio::join!(
            db.save_task_execution_policy("owner",task,selection(&view,&["a"])),
            db.save_task_execution_policy("owner",task,selection(&view,&["a"])),
        );
        assert!(matches!((first,second),(Ok(_),Err(CoreError::Conflict))|(Err(CoreError::Conflict),Ok(_))));
        let narrowed=db.task_execution_policy("owner",task).await.unwrap();
        assert!(narrowed.restricted&&!narrowed.policy_restricted&&!narrowed.stale);
        assert_eq!(narrowed.version,1);
        assert_eq!(narrowed.executor_ids,["a"]);
        let audited:i64=sqlx::query_scalar(
            "SELECT count(*) FROM task_execution_policy_drafts d JOIN activity a ON a.resource_id=d.id::text
             JOIN tasks t ON t.id=d.task_id AND t.version=d.task_version
             WHERE a.actor_id='owner' AND a.action='task_execution_policy_drafts.insert' AND t.status='todo'",
        ).fetch_one(&db.pool).await.unwrap();
        assert_eq!(audited,1);

        // Remove 'a', then reuse its public identifier. Neither revision may
        // silently select 'b' or the new 'a' against the old owner's decision.
        let mut updated=policy.clone();
        updated["executors"].as_array_mut().unwrap().remove(0);
        updated["definitions"][0]["executorIds"]=json!(["b"]);
        for version in [2,3] {
            if version==3 {
                updated=policy.clone();
                updated["executors"][0]["name"]=json!("Replacement");
                updated["restricted"]=json!(true);
            }
            sqlx::query("INSERT INTO agent_policy_revisions(workspace_id,version,policy,created_by) VALUES ($1,$2,$3,$4)")
                .bind(ws).bind(version).bind(Json(&updated)).bind(admin).execute(&db.pool).await.unwrap();
            let stale=db.task_execution_policy("owner",task).await.unwrap();
            assert!(stale.stale&&stale.restricted&&stale.executor_ids.is_empty());
            assert!(matches!(db.save_task_execution_policy("owner",task,selection(&narrowed,&["a"])).await,Err(CoreError::Conflict)));
        }
        let fresh=db.task_execution_policy("owner",task).await.unwrap();
        let chosen=db.save_task_execution_policy("owner",task,selection(&fresh,&["a","b"])).await.unwrap();
        assert!(chosen.restricted&&chosen.policy_restricted&&!chosen.stale);
        assert_eq!(chosen.executor_ids,["b","a"]);
        sqlx::query("INSERT INTO model_registry_revisions(workspace_id,version,providers,created_by)
            SELECT workspace_id,2,'[]',created_by FROM model_registry_revisions WHERE version=1")
            .execute(&db.pool).await.unwrap();
        let changed=db.task_execution_policy("owner",task).await.unwrap();
        assert!(changed.stale&&changed.executor_ids.is_empty());
        assert_eq!(changed.executors.len(),1);
        assert!(matches!(db.save_task_execution_policy("owner",task,selection(&changed,&["b"])).await,Err(CoreError::InvalidInput)));
        sqlx::query("UPDATE members SET role='guest' WHERE user_id='owner'").execute(&db.pool).await.unwrap();
        assert!(matches!(db.task_execution_policy("owner",task).await,Err(CoreError::Forbidden)));
        assert!(matches!(db.save_task_execution_policy("owner",task,selection(&changed,&["a"])).await,Err(CoreError::Forbidden)));
        sqlx::query("UPDATE tasks SET owner_id=$1,worker_id=$2,version=version+1")
            .bind(admin).bind(other).execute(&db.pool).await.unwrap();
        let reassigned=db.task_execution_policy("admin",task).await.unwrap();
        assert!(reassigned.stale&&reassigned.executors.is_empty()&&reassigned.executor_ids.is_empty());
        assert!(matches!(db.save_task_execution_policy("admin",task,selection(&changed,&["a"])).await,Err(CoreError::Conflict)));
    }).await;
    sqlx::query(&format!("DROP SCHEMA {schema} CASCADE"))
        .execute(&pool)
        .await
        .unwrap();
    result.unwrap();
}
