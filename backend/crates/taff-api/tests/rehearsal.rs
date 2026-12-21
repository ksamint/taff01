//! Exercise the transactional state boundary with two independent connections.
//! Authentication and browser interaction are covered by the console flow.
use serde_json::json;
use sqlx::{PgPool, postgres::PgConnectOptions};
use taff_db::{Db, rehearsal::Input};
use taff_domain::CoreError;
use uuid::Uuid;

#[tokio::test]
async fn private_rehearsal_serializes_claims_and_rechecks_admin() {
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
    let schema = format!("rehearsal_{}", Uuid::new_v4().simple());
    let [workspace, other, id] = std::array::from_fn(|_| Uuid::new_v4());
    let mut fixture = pool.begin().await.unwrap();
    sqlx::raw_sql(&format!(
        "CREATE SCHEMA {schema}; SET LOCAL search_path TO {schema}"
    ))
    .execute(&mut *fixture)
    .await
    .unwrap();
    for table in ["workspaces", "members", "activity", "agent_rehearsals"] {
        sqlx::query(&format!(
            "CREATE TABLE {table} (LIKE public.{table} INCLUDING ALL)"
        ))
        .execute(&mut *fixture)
        .await
        .unwrap();
    }
    sqlx::raw_sql(
        "CREATE TRIGGER agent_rehearsals_audit_change AFTER INSERT OR UPDATE OR DELETE
        ON agent_rehearsals FOR EACH ROW EXECUTE FUNCTION public.taff_audit_change()",
    )
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query("INSERT INTO workspaces(id,name) VALUES ($1,'Demo'),($2,'Other')")
        .bind(workspace)
        .bind(other)
        .execute(&mut *fixture)
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO members(id,workspace_id,user_id,name,kind,role) VALUES
      (gen_random_uuid(),$1,'owner','Owner','person','admin'),
      (gen_random_uuid(),$1,'second','Second','person','admin'),
      (gen_random_uuid(),$1,'member','Member','person','member'),
      (gen_random_uuid(),$1,'guest','Guest','person','guest'),
      (gen_random_uuid(),$2,'owner','Owner','person','admin')",
    )
    .bind(workspace)
    .bind(other)
    .execute(&mut *fixture)
    .await
    .unwrap();
    fixture.commit().await.unwrap();
    let mut scoped: url::Url = database.parse().unwrap();
    scoped
        .query_pairs_mut()
        .append_pair("options[search_path]", &schema);
    let test_pool = pool.clone();
    let target = schema.clone();
    let result = tokio::spawn(async move {
        let command = |ws: Uuid, v: i32, name: &str| -> Input {
            serde_json::from_value(json!({"workspaceId":ws,"id":id,"version":v,"command":name}))
                .unwrap()
        };
        let cmd = |v, name| command(workspace, v, name);
        let db = Db::connect(scoped.as_str()).await.unwrap();
        for user in ["member", "guest"] {
            assert!(matches!(
                db.rehearse(user, cmd(0, "start")).await,
                Err(CoreError::Forbidden)
            ));
        }
        let created = db.rehearse("owner", cmd(0, "start")).await.unwrap();
        assert_eq!(created.status, "queued");
        assert_eq!(
            db.last_rehearsal("owner", workspace)
                .await
                .unwrap()
                .unwrap()
                .id,
            id
        );
        assert!(
            db.last_rehearsal("second", workspace)
                .await
                .unwrap()
                .is_none()
        );
        assert!(db.last_rehearsal("owner", other).await.unwrap().is_none());
        assert_eq!(created.version, 1);
        assert!(matches!(
            db.rehearse("owner", cmd(0, "start")).await,
            Err(CoreError::Conflict)
        ));
        assert!(matches!(
            db.rehearse("second", cmd(1, "read")).await,
            Err(CoreError::NotFound)
        ));
        assert!(matches!(
            db.rehearse("owner", command(other, 1, "read")).await,
            Err(CoreError::NotFound)
        ));
        let peer = Db::connect(scoped.as_str()).await.unwrap();
        let (a, b) = tokio::join!(
            db.rehearse("owner", cmd(1, "claim")),
            peer.rehearse("owner", cmd(1, "claim"))
        );
        assert!(matches!(
            (a, b),
            (Ok(_), Err(CoreError::Conflict)) | (Err(CoreError::Conflict), Ok(_))
        ));
        db.rehearse("owner", cmd(2, "reserve")).await.unwrap();
        let uncertain = db.rehearse("owner", cmd(3, "disconnect")).await.unwrap();
        assert_eq!(uncertain.status, "reconcile");
        assert_eq!(uncertain.reserved_micros, 100);
        assert!(matches!(
            peer.rehearse("owner", cmd(3, "settle")).await,
            Err(CoreError::Conflict)
        ));
        drop(db);
        drop(peer);
        let db = Db::connect(scoped.as_str()).await.unwrap();
        let current = db.rehearse("owner", cmd(0, "read")).await.unwrap();
        assert_eq!(current.status, "reconcile");
        assert_eq!(current.version, 4);
        for (version, command) in (4..).zip(["reconcile", "resume", "claim", "submit"]) {
            db.rehearse("owner", cmd(version, command)).await.unwrap();
        }
        let (a, b) = tokio::join!(
            db.rehearse("owner", cmd(8, "approve")),
            db.rehearse("owner", cmd(8, "approve"))
        );
        assert!(matches!(
            (a, b),
            (Ok(_), Err(CoreError::Conflict)) | (Err(CoreError::Conflict), Ok(_))
        ));
        db.rehearse("owner", cmd(9, "approveMemory")).await.unwrap();
        let report = db.rehearse("owner", cmd(10, "finish")).await.unwrap();
        assert_eq!(report.status, "reportReview");
        assert_eq!((report.spent_micros, report.reserved_micros), (190, 0));
        let final_view = db.rehearse("owner", cmd(11, "acceptReport")).await.unwrap();
        assert_eq!(final_view.status, "completed");
        assert!(final_view.actions.is_empty());
        let pending = Uuid::new_v4();
        let mut start = cmd(0, "start");
        start.id = pending;
        db.rehearse("owner", start).await.unwrap();
        sqlx::query(&format!(
            "UPDATE {target}.members SET role='member' WHERE workspace_id=$1 AND user_id='owner'"
        ))
        .bind(workspace)
        .execute(&test_pool)
        .await
        .unwrap();
        for action in ["read", "claim"] {
            assert!(db.last_rehearsal("owner", workspace).await.is_err());
            let mut input = cmd(1, action);
            input.id = pending;
            assert!(matches!(
                db.rehearse("owner", input).await,
                Err(CoreError::Forbidden)
            ));
        }
        let audits: i64 = sqlx::query_scalar(&format!(
            "SELECT count(*) FROM {target}.activity WHERE action LIKE 'agent_rehearsals.%'"
        ))
        .fetch_one(&test_pool)
        .await
        .unwrap();
        assert_eq!(audits, 13);
    })
    .await;
    sqlx::raw_sql(&format!("DROP SCHEMA {schema} CASCADE"))
        .execute(&pool)
        .await
        .unwrap();
    result.unwrap();
}
