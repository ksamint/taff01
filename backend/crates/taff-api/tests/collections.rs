// Spec docs/spec/work-structure.md WS-4 (plan 0005 W2): admins create
// collections and choose their lead; admins and the current lead edit them;
// anyone in the organization but a guest reads them with their roll-ups. A
// collection hides nothing and grants nothing.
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

const FIXTURE_SECRET: &str = "taff-collections-fixture-secret-not-for-production";
const ORIGIN: &str = "http://localhost:3000";
const BASE: &str = "/api/collections";

async fn request(
    app: &Router,
    user: &str,
    method: Method,
    path: &str,
    input: Value,
    status: StatusCode,
) -> Value {
    let token = format!("collection-fixture-{user}");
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
async fn collections_nest_roll_up_and_follow_current_authority() {
    let Ok(database) = std::env::var("TEST_DATABASE_URL") else {
        assert!(
            std::env::var_os("TAFF_REQUIRE_SQL_PARITY").is_none(),
            "collections integration requires TEST_DATABASE_URL"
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
        "collections integration requires a loopback _test database"
    );
    let pool = PgPool::connect_with(options).await.unwrap();
    let schema = format!("collections_{}", Uuid::new_v4().simple());
    let [
        workspace,
        outside,
        alpha,
        beta,
        archived,
        foreign,
        admin,
        member,
        guest,
        agent,
        stranger,
        leaver,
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
        "project_updates",
        "collections",
        "collection_projects",
        "activity",
    ] {
        sqlx::query(&format!(
            "CREATE TABLE {table} (LIKE public.{table} INCLUDING ALL)"
        ))
        .execute(&mut *fixture)
        .await
        .unwrap();
    }
    // The keys migration 0053 relies on: the parent, the links and the lead.
    sqlx::raw_sql(
        "ALTER TABLE collections ADD FOREIGN KEY (workspace_id, parent_id)
           REFERENCES collections (workspace_id, id);
         ALTER TABLE collections ADD FOREIGN KEY (workspace_id, lead_member_id)
           REFERENCES members (workspace_id, id) ON DELETE SET NULL (lead_member_id);
         ALTER TABLE collection_projects ADD FOREIGN KEY (workspace_id, collection_id)
           REFERENCES collections (workspace_id, id) ON DELETE CASCADE;
         ALTER TABLE collection_projects ADD FOREIGN KEY (workspace_id, project_id)
           REFERENCES projects (workspace_id, id) ON DELETE CASCADE;",
    )
    .execute(&mut *fixture)
    .await
    .unwrap();
    for table in ["collections", "collection_projects"] {
        sqlx::query(&format!(
            "CREATE TRIGGER {table}_audit_change AFTER INSERT OR UPDATE OR DELETE
             ON {table} FOR EACH ROW EXECUTE FUNCTION public.taff_audit_change()"
        ))
        .execute(&mut *fixture)
        .await
        .unwrap();
    }
    let people = ["admin", "demoted", "member", "guest", "outsider", "leaver"];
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
         SELECT name,name,'collection-fixture-' || name,now() + interval '1 hour'
         FROM unnest($1::text[]) AS users(name)",
    )
    .bind(people)
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query("INSERT INTO workspaces (id,name) VALUES ($1,'Collections'),($2,'Outside')")
        .bind(workspace)
        .bind(outside)
        .execute(&mut *fixture)
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO members (id,workspace_id,user_id,name,kind,role) VALUES
         ($3,$1,'admin','Admin','person','admin'),
         (gen_random_uuid(),$1,'demoted','Demoted','person','admin'),
         ($4,$1,'member','Member','person','member'),
         ($5,$1,'guest','Guest','person','guest'),
         ($6,$1,NULL,'Agent','agent','member'),
         ($7,$2,'outsider','Outsider','person','admin'),
         ($8,$1,'leaver','Leaver','person','member')",
    )
    .bind(workspace)
    .bind(outside)
    .bind(admin)
    .bind(member)
    .bind(guest)
    .bind(agent)
    .bind(stranger)
    .bind(leaver)
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO projects (id,workspace_id,name,archived) VALUES
         ($1,$5,'Alpha',false),($2,$5,'Beta',false),($3,$5,'Old',true),($4,$6,'Foreign',false)",
    )
    .bind(alpha)
    .bind(beta)
    .bind(archived)
    .bind(foreign)
    .bind(workspace)
    .bind(outside)
    .execute(&mut *fixture)
    .await
    .unwrap();
    // Alpha: one done, one overdue, one archived; Beta: one in progress.
    // Alpha's latest health is at risk; Beta has no update.
    sqlx::query(
        "INSERT INTO tasks (workspace_id,project_id,owner_id,number,title,status,due_at,archived_at) VALUES
         ($1,$2,$4,1,'Done','done',now() - interval '2 days',NULL),
         ($1,$2,$4,2,'Late','todo',now() - interval '1 day',NULL),
         ($1,$2,$4,3,'Gone','todo',now() - interval '1 day',now()),
         ($1,$3,$4,4,'Going','in_progress',now() + interval '3 days',NULL)",
    )
    .bind(workspace)
    .bind(alpha)
    .bind(beta)
    .bind(admin)
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO project_updates (workspace_id,project_id,author_id,health,body,created_at) VALUES
         ($1,$2,$3,'on_track','Fine',now() - interval '2 days'),
         ($1,$2,$3,'at_risk','Late',now() - interval '1 day')",
    )
    .bind(workspace)
    .bind(alpha)
    .bind(admin)
    .execute(&mut *fixture)
    .await
    .unwrap();
    fixture.commit().await.unwrap();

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
        let list = format!("{BASE}?workspaceId={workspace}");
        let create = |name: &str, kind: &str, parent: Option<&str>, lead: Option<Uuid>| {
            json!({"workspaceId": workspace, "kind": kind, "name": name,
                   "parentId": parent, "leadMemberId": lead})
        };

        // WS-4.1: only a human admin creates.
        for user in ["member", "guest"] {
            request(&app, user, Method::POST, BASE, create("Nope", "initiative", None, None), StatusCode::FORBIDDEN)
                .await;
        }
        request(&app, "outsider", Method::POST, BASE, create("Nope", "initiative", None, None), StatusCode::NOT_FOUND)
            .await;
        let growth = request(
            &app,
            "admin",
            Method::POST,
            BASE,
            create(" Growth ", "initiative", None, Some(member)),
            StatusCode::CREATED,
        )
        .await;
        assert_eq!(growth["name"], "Growth");
        assert_eq!(growth["kind"], "initiative");
        assert_eq!(growth["leadMemberId"], json!(member));
        assert_eq!(growth["parentId"], Value::Null);
        assert_eq!(growth["version"], 1);
        let growth_id = id(&growth);
        let growth_path = format!("{BASE}/{growth_id}");

        // Invalid names and kinds; a lead who is an agent, a guest or a stranger.
        for invalid in [
            create(" ", "initiative", None, None),
            create(&"x".repeat(81), "initiative", None, None),
            create("Agent lead", "initiative", None, Some(agent)),
            create("Guest lead", "initiative", None, Some(guest)),
            create("Stranger lead", "initiative", None, Some(stranger)),
            create("Unknown parent", "initiative", Some(&Uuid::new_v4().to_string()), None),
            create("Kind", "programme", None, None),
        ] {
            request(&app, "admin", Method::POST, BASE, invalid, StatusCode::BAD_REQUEST).await;
        }

        // Three levels and no more; a portfolio and an initiative nest alike.
        let markets = request(
            &app,
            "admin",
            Method::POST,
            BASE,
            create("Markets", "portfolio", Some(&growth_id), None),
            StatusCode::CREATED,
        )
        .await;
        let markets_id = id(&markets);
        let asia = request(
            &app,
            "admin",
            Method::POST,
            BASE,
            create("Asia", "initiative", Some(&markets_id), None),
            StatusCode::CREATED,
        )
        .await;
        let asia_id = id(&asia);
        request(
            &app,
            "admin",
            Method::POST,
            BASE,
            create("Fourth", "initiative", Some(&asia_id), None),
            StatusCode::BAD_REQUEST,
        )
        .await;

        // WS-4.2: members read; a guest has no collection directory.
        let collections = request(&app, "member", Method::GET, &list, Value::Null, StatusCode::OK).await;
        assert_eq!(collections.as_array().unwrap().len(), 3);
        request(&app, "member", Method::GET, &growth_path, Value::Null, StatusCode::OK).await;
        request(&app, "guest", Method::GET, &list, Value::Null, StatusCode::FORBIDDEN).await;
        request(&app, "guest", Method::GET, &growth_path, Value::Null, StatusCode::NOT_FOUND).await;
        request(&app, "outsider", Method::GET, &growth_path, Value::Null, StatusCode::NOT_FOUND).await;
        let theirs = request(
            &app,
            "outsider",
            Method::GET,
            &format!("{BASE}?workspaceId={outside}"),
            Value::Null,
            StatusCode::OK,
        )
        .await;
        assert_eq!(theirs, json!([]));

        // Links: the lead links its own collection; others may not.
        let link = |collection: &str, project: Uuid| format!("{BASE}/{collection}/projects/{project}");
        request(&app, "guest", Method::PUT, &link(&growth_id, alpha), Value::Null, StatusCode::NOT_FOUND)
            .await;
        request(&app, "member", Method::PUT, &link(&markets_id, alpha), Value::Null, StatusCode::FORBIDDEN)
            .await;
        let linked = request(&app, "member", Method::PUT, &link(&growth_id, alpha), Value::Null, StatusCode::OK)
            .await;
        assert_eq!(linked["projectIds"], json!([alpha]));
        assert_eq!(linked["version"], 2);
        let again = request(&app, "member", Method::PUT, &link(&growth_id, alpha), Value::Null, StatusCode::OK)
            .await;
        assert_eq!(again["version"], 2, "linking twice changes nothing");
        for invalid in [foreign, archived, Uuid::new_v4()] {
            request(&app, "admin", Method::PUT, &link(&growth_id, invalid), Value::Null, StatusCode::BAD_REQUEST)
                .await;
        }
        // A project may sit in several collections; the roll-up counts it once.
        request(&app, "admin", Method::PUT, &link(&asia_id, alpha), Value::Null, StatusCode::OK).await;
        request(&app, "admin", Method::PUT, &link(&markets_id, beta), Value::Null, StatusCode::OK).await;
        let growth = request(&app, "member", Method::GET, &growth_path, Value::Null, StatusCode::OK).await;
        assert_eq!(
            growth["rollup"],
            json!({"projects": 2, "tasks": 3, "done": 1, "overdue": 1,
                   "onTrack": 0, "atRisk": 1, "offTrack": 0, "unrated": 1})
        );
        let markets = request(&app, "member", Method::GET, &format!("{BASE}/{markets_id}"), Value::Null, StatusCode::OK)
            .await;
        assert_eq!(markets["rollup"]["projects"], 2);
        let asia = request(&app, "member", Method::GET, &format!("{BASE}/{asia_id}"), Value::Null, StatusCode::OK)
            .await;
        assert_eq!(asia["rollup"]["tasks"], 2);

        // Edits: versions guard them; only an admin changes the lead or archives.
        let edit = |collection: &Value, change: Value| {
            let mut body = json!({
                "version": collection["version"],
                "kind": collection["kind"],
                "name": collection["name"],
                "parentId": collection["parentId"],
                "leadMemberId": collection["leadMemberId"],
                "archived": !collection["archivedAt"].is_null(),
            });
            for (key, value) in change.as_object().unwrap() {
                body[key] = value.clone();
            }
            body
        };
        request(&app, "member", Method::PATCH, &growth_path, edit(&growth, json!({"version": 1})), StatusCode::CONFLICT)
            .await;
        let renamed = request(
            &app,
            "member",
            Method::PATCH,
            &growth_path,
            edit(&growth, json!({"name": "Growth 2027", "kind": "portfolio"})),
            StatusCode::OK,
        )
        .await;
        assert_eq!(renamed["name"], "Growth 2027");
        assert_eq!(renamed["kind"], "portfolio");
        request(&app, "member", Method::PATCH, &growth_path, edit(&renamed, json!({"leadMemberId": null})), StatusCode::FORBIDDEN)
            .await;
        request(&app, "member", Method::PATCH, &growth_path, edit(&renamed, json!({"archived": true})), StatusCode::FORBIDDEN)
            .await;
        request(&app, "member", Method::PATCH, &format!("{BASE}/{markets_id}"), edit(&markets, json!({"name": "Mine"})), StatusCode::FORBIDDEN)
            .await;
        for lead in [agent, guest, stranger] {
            request(&app, "admin", Method::PATCH, &growth_path, edit(&renamed, json!({"leadMemberId": lead})), StatusCode::BAD_REQUEST)
                .await;
        }

        // Moves: no cycle, no fourth level, and the mover manages the new parent.
        request(&app, "admin", Method::PATCH, &growth_path, edit(&renamed, json!({"parentId": asia_id})), StatusCode::BAD_REQUEST)
            .await;
        request(&app, "admin", Method::PATCH, &growth_path, edit(&renamed, json!({"parentId": growth_id})), StatusCode::BAD_REQUEST)
            .await;
        let ops = request(&app, "admin", Method::POST, BASE, create("Ops", "portfolio", None, None), StatusCode::CREATED)
            .await;
        request(&app, "admin", Method::PATCH, &growth_path, edit(&renamed, json!({"parentId": id(&ops)})), StatusCode::BAD_REQUEST)
            .await;
        let solo = request(&app, "admin", Method::POST, BASE, create("Solo", "initiative", None, Some(member)), StatusCode::CREATED)
            .await;
        let solo_path = format!("{BASE}/{}", id(&solo));
        request(&app, "member", Method::PATCH, &solo_path, edit(&solo, json!({"parentId": id(&ops)})), StatusCode::FORBIDDEN)
            .await;
        let solo = request(&app, "member", Method::PATCH, &solo_path, edit(&solo, json!({"parentId": growth_id})), StatusCode::OK)
            .await;
        assert_eq!(solo["parentId"], json!(growth_id), "a lead moves under a collection it leads");
        let solo = request(&app, "admin", Method::PATCH, &solo_path, edit(&solo, json!({"parentId": id(&ops)})), StatusCode::OK)
            .await;
        assert_eq!(solo["parentId"], json!(id(&ops)));

        // Archive: refused while an active child remains; hidden from the list;
        // no links while archived; a restore needs an active parent.
        let markets = request(&app, "admin", Method::GET, &format!("{BASE}/{markets_id}"), Value::Null, StatusCode::OK)
            .await;
        request(&app, "admin", Method::PATCH, &format!("{BASE}/{markets_id}"), edit(&markets, json!({"archived": true})), StatusCode::CONFLICT)
            .await;
        let asia = request(&app, "admin", Method::GET, &format!("{BASE}/{asia_id}"), Value::Null, StatusCode::OK)
            .await;
        let asia = request(&app, "admin", Method::PATCH, &format!("{BASE}/{asia_id}"), edit(&asia, json!({"archived": true})), StatusCode::OK)
            .await;
        assert!(asia["archivedAt"].is_string());
        request(&app, "admin", Method::PUT, &link(&asia_id, beta), Value::Null, StatusCode::CONFLICT).await;
        let markets = request(&app, "admin", Method::PATCH, &format!("{BASE}/{markets_id}"), edit(&markets, json!({"archived": true})), StatusCode::OK)
            .await;
        request(&app, "admin", Method::PATCH, &format!("{BASE}/{asia_id}"), edit(&asia, json!({"archived": false})), StatusCode::BAD_REQUEST)
            .await;
        let growth = request(&app, "member", Method::GET, &growth_path, Value::Null, StatusCode::OK).await;
        assert_eq!(growth["rollup"]["projects"], 1, "archived descendants leave the roll-up");
        let collections = request(&app, "member", Method::GET, &list, Value::Null, StatusCode::OK).await;
        assert_eq!(collections.as_array().unwrap().len(), 3, "Growth, Ops and Solo");
        request(&app, "admin", Method::PATCH, &format!("{BASE}/{markets_id}"), edit(&markets, json!({"archived": false})), StatusCode::OK)
            .await;

        // An archived project leaves the links and the roll-up; unlinking is idempotent.
        sqlx::query(&format!("UPDATE {test_schema}.projects SET archived = true WHERE id = $1"))
            .bind(alpha)
            .execute(&test_pool)
            .await
            .unwrap();
        let growth = request(&app, "member", Method::GET, &growth_path, Value::Null, StatusCode::OK).await;
        assert_eq!(growth["projectIds"], json!([]));
        assert_eq!(growth["rollup"]["projects"], 1, "Beta through Markets");
        sqlx::query(&format!("UPDATE {test_schema}.projects SET archived = false WHERE id = $1"))
            .bind(alpha)
            .execute(&test_pool)
            .await
            .unwrap();
        let unlinked = request(&app, "member", Method::DELETE, &link(&growth_id, alpha), Value::Null, StatusCode::OK)
            .await;
        assert_eq!(unlinked["projectIds"], json!([]));
        let version = unlinked["version"].clone();
        let unlinked = request(&app, "member", Method::DELETE, &link(&growth_id, alpha), Value::Null, StatusCode::OK)
            .await;
        assert_eq!(unlinked["version"], version);

        // A lead who becomes a guest loses the collection at once.
        sqlx::query(&format!("UPDATE {test_schema}.members SET role = 'guest' WHERE id = $1"))
            .bind(member)
            .execute(&test_pool)
            .await
            .unwrap();
        request(&app, "member", Method::PUT, &link(&growth_id, alpha), Value::Null, StatusCode::NOT_FOUND)
            .await;
        request(&app, "member", Method::GET, &list, Value::Null, StatusCode::FORBIDDEN).await;
        sqlx::query(&format!("UPDATE {test_schema}.members SET role = 'member' WHERE id = $1"))
            .bind(member)
            .execute(&test_pool)
            .await
            .unwrap();
        request(&app, "member", Method::PUT, &link(&growth_id, alpha), Value::Null, StatusCode::OK).await;

        // A lead who leaves the organization is no longer a lead.
        let led = request(&app, "admin", Method::POST, BASE, create("Led", "initiative", None, Some(leaver)), StatusCode::CREATED)
            .await;
        let mut removal = test_pool.begin().await.unwrap();
        sqlx::query("SELECT set_config('taff.actor_id', 'admin', true)")
            .execute(&mut *removal)
            .await
            .unwrap();
        sqlx::query(&format!("DELETE FROM {test_schema}.members WHERE id = $1"))
            .bind(leaver)
            .execute(&mut *removal)
            .await
            .unwrap();
        removal.commit().await.unwrap();
        let led = request(&app, "admin", Method::GET, &format!("{BASE}/{}", id(&led)), Value::Null, StatusCode::OK)
            .await;
        assert_eq!(led["leadMemberId"], Value::Null);

        // An admin who loses the role loses the authority.
        request(&app, "demoted", Method::POST, BASE, create("Before", "initiative", None, None), StatusCode::CREATED)
            .await;
        sqlx::query(&format!(
            "UPDATE {test_schema}.members SET role = 'member' WHERE user_id = 'demoted'"
        ))
        .execute(&test_pool)
        .await
        .unwrap();
        request(&app, "demoted", Method::POST, BASE, create("After", "initiative", None, None), StatusCode::FORBIDDEN)
            .await;
        request(&app, "demoted", Method::PUT, &link(&markets_id, alpha), Value::Null, StatusCode::FORBIDDEN)
            .await;
        request(&app, "demoted", Method::GET, &list, Value::Null, StatusCode::OK).await;

        // Malformed requests.
        request(&app, "admin", Method::GET, &format!("{BASE}/not-a-uuid"), Value::Null, StatusCode::BAD_REQUEST)
            .await;
        request(&app, "admin", Method::POST, BASE, json!({"workspaceId": workspace, "kind": "initiative", "name": "X", "extra": 1}), StatusCode::BAD_REQUEST)
            .await;

        // A collection changes no project authority: nothing outside its two tables was written.
        let audit: Vec<String> = sqlx::query_scalar(&format!(
            "SELECT DISTINCT action FROM {test_schema}.activity WHERE workspace_id=$1 ORDER BY action",
        ))
        .bind(workspace)
        .fetch_all(&test_pool)
        .await
        .unwrap();
        for action in [
            "collections.insert",
            "collections.update",
            "collection_projects.insert",
            "collection_projects.delete",
        ] {
            assert!(audit.iter().any(|item| item == action), "{action} audited");
        }
        assert!(
            audit.iter().all(|action| action.starts_with("collections.")
                || action.starts_with("collection_projects.")),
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
