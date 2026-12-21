use super::*;
use sqlx::{PgPool, postgres::PgConnectOptions};

fn input(version: i32) -> Retrospective {
    Retrospective {
        version,
        decision: "request_changes".into(),
        reason: "  Check the third paragraph  ".into(),
    }
}

#[tokio::test]
async fn completion_requires_evidence_and_retrospectives_preserve_the_original() {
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
    let schema = format!("reviews_{}", Uuid::new_v4().simple());
    let pool = PgPool::connect_with(options.options([("search_path", &schema)]))
        .await
        .unwrap();
    let [
        ws,
        agent,
        owner,
        supervisor,
        task,
        automatic,
        accepted,
        unknown,
        uncertain,
    ] = std::array::from_fn(|_| Uuid::new_v4());
    let mut tx = pool.begin().await.unwrap();
    sqlx::query(&format!("CREATE SCHEMA {schema}"))
        .execute(&mut *tx)
        .await
        .unwrap();
    for table in [
        "workspaces",
        "members",
        "agent_profiles",
        "runs",
        "tasks",
        "run_artifacts",
        "review_checks",
        "review_items",
        "inbox_items",
        "activity",
        "run_retrospectives",
        "agent_memory_proposals",
        "agent_memories",
        "agent_policy_revisions",
        "task_execution_policy_drafts",
    ] {
        sqlx::query(&format!(
            "CREATE TABLE {table} (LIKE public.{table} INCLUDING ALL)"
        ))
        .execute(&mut *tx)
        .await
        .unwrap();
    }
    sqlx::raw_sql(&format!(r#"
        CREATE TRIGGER runs_audit AFTER UPDATE ON runs FOR EACH ROW EXECUTE FUNCTION public.taff_audit_change();
        CREATE TRIGGER run_retrospectives_audit_change AFTER INSERT ON run_retrospectives FOR EACH ROW EXECUTE FUNCTION public.taff_audit_change();
        INSERT INTO workspaces(id,name) VALUES ('{ws}','Review');
        INSERT INTO members(workspace_id,id,name,kind,user_id,role) VALUES
            ('{ws}','{agent}','Agent','agent',NULL,'member'),
            ('{ws}','{owner}','Owner','person','owner','member'),
            ('{ws}','{supervisor}','Lead','person','lead','member'),
            ('{ws}',gen_random_uuid(),'Guest','person','guest','guest'),
            ('{ws}',gen_random_uuid(),'Member','person','member','member');
        INSERT INTO agent_profiles(workspace_id,id,supervisor_id) VALUES ('{ws}','{agent}','{supervisor}');
        INSERT INTO tasks(workspace_id,id,number,title,owner_id,status) VALUES ('{ws}','{task}',1,'Document','{owner}','done');
        INSERT INTO runs(workspace_id,id,task_id,agent_id,status)
            SELECT '{ws}',id,'{task}','{agent}','completed' FROM unnest(ARRAY['{automatic}','{accepted}','{unknown}','{uncertain}']::uuid[]) id;
        INSERT INTO run_artifacts(workspace_id,run_id,content,mime_type,name)
            SELECT workspace_id,id,'Sample','text/plain','Draft' FROM runs;
        INSERT INTO review_checks(workspace_id,id,matches_description,verifiable,within_permissions)
            SELECT workspace_id,id,id='{accepted}',id='{accepted}',id='{accepted}' FROM runs;
        INSERT INTO review_items(workspace_id,run_id,artifact_id,decision,reviewed_by)
            SELECT workspace_id,run_id,id,'approve','{owner}' FROM run_artifacts WHERE run_id='{accepted}';
        INSERT INTO inbox_items(workspace_id,member_id,title,kind,run_id)
            SELECT workspace_id,'{owner}','Document','done',id FROM runs WHERE id IN ('{automatic}','{uncertain}');
        SET LOCAL taff.actor_id='owner';
        UPDATE runs SET version=CASE WHEN id='{uncertain}' THEN 3 ELSE 2 END;
    "#)).execute(&mut *tx).await.unwrap();
    tx.commit().await.unwrap();

    let db = Db { pool: pool.clone() };
    let result = tokio::spawn(async move {
        let history = db
            .run_completions("owner", Some(agent), None)
            .await
            .unwrap();
        assert_eq!(history.len(), 4);
        let get = |id| history.iter().find(|item| item.run_id == id).unwrap();
        assert_eq!(get(accepted).outcome, "accepted");
        assert_eq!(get(unknown).outcome, "unknown");
        assert_eq!(get(uncertain).outcome, "unknown");
        assert_eq!(get(automatic).outcome, "automatic");
        assert!(get(automatic).can_review);
        assert!(matches!(
            db.run_completions("outsider", Some(agent), None).await,
            Err(CoreError::NotFound)
        ));
        for id in [accepted, unknown] {
            assert!(matches!(
                db.review_history("owner", id, input(2)).await,
                Err(CoreError::Forbidden)
            ));
        }
        for user in ["guest", "member"] {
            assert!(
                !db.run_completions(user, None, Some(automatic))
                    .await
                    .unwrap()[0]
                    .can_review
            );
            assert!(matches!(
                db.review_history(user, automatic, input(2)).await,
                Err(CoreError::Forbidden)
            ));
        }
        assert!(
            db.run_completions("lead", None, Some(automatic))
                .await
                .unwrap()[0]
                .can_review
        );
        sqlx::query("UPDATE agent_profiles SET supervisor_id=NULL")
            .execute(&db.pool)
            .await
            .unwrap();
        assert!(matches!(
            db.review_history("lead", automatic, input(2)).await,
            Err(CoreError::Forbidden)
        ));
        assert!(matches!(
            db.review_history("owner", automatic, input(1)).await,
            Err(CoreError::Conflict)
        ));
        let mut blank = input(2);
        blank.reason = "   ".into();
        assert!(matches!(
            db.review_history("owner", automatic, blank).await,
            Err(CoreError::InvalidInput)
        ));
        let (first, second) = tokio::join!(
            db.review_history("owner", automatic, input(2)),
            db.review_history("owner", automatic, input(2))
        );
        assert!(matches!(
            (first, second),
            (Ok(_), Err(CoreError::Conflict)) | (Err(CoreError::Conflict), Ok(_))
        ));
        let after = db
            .run_completions("owner", None, Some(automatic))
            .await
            .unwrap()
            .pop()
            .unwrap();
        assert!(!after.can_review);
        assert_eq!(after.outcome, "automatic");
        assert_eq!(after.retrospective.as_deref(), Some("request_changes"));
        let count:i64=sqlx::query_scalar(
          "SELECT count(*) FROM run_retrospectives rr JOIN activity a ON a.resource_id=rr.id::text
           JOIN runs r ON r.id=rr.run_id JOIN tasks t ON t.id=r.task_id
           WHERE a.action='run_retrospectives.insert' AND a.actor_id='owner'
             AND rr.reason='Check the third paragraph' AND rr.reviewer_id=t.owner_id
             AND r.status='completed' AND r.version=2 AND t.status='done'"
        ).fetch_one(&db.pool).await.unwrap();
        assert_eq!(count, 1);

        // A retrospective cannot create a lesson. Two concurrent rejections
        // of the one true acceptance produce one decision and no note.
        sqlx::query("UPDATE agent_profiles SET supervisor_id=$1")
            .bind(supervisor)
            .execute(&db.pool)
            .await
            .unwrap();
        let rows = db.scan_memory_proposals("lead", agent).await.unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].run_id, accepted);
        let reject =
            || db.decide_memory_proposal("lead", rows[0].id, crate::proposals::Decision::Reject {});
        let result = tokio::join!(reject(), reject());
        assert!(matches!(
            result,
            (Ok(_), Err(CoreError::Conflict)) | (Err(CoreError::Conflict), Ok(_))
        ));
        let after = db.scan_memory_proposals("lead", agent).await.unwrap();
        assert_eq!(after.len(), 1);
        assert_eq!(after[0].status, "rejected");
        assert!(db.agent_memories("lead", agent).await.unwrap().is_empty());
    })
    .await;
    sqlx::query(&format!("DROP SCHEMA {schema} CASCADE"))
        .execute(&pool)
        .await
        .unwrap();
    result.unwrap();
}
