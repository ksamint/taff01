//! Serialize commands for a private rehearsal under the caller's current
//! workspace role. Only a synthetic worker snapshot can change here.
use crate::{Db, MutationActor, time_tracking::workspace_person};
use serde::Deserialize;
use sqlx::types::Json;
use taff_domain::{Action, CoreError, Result};
use taff_worker::rehearsal::{Command, Snapshot, View};
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Input {
    pub workspace_id: Uuid,
    pub id: Uuid,
    pub version: i32,
    pub command: Command,
}

impl Db {
    pub async fn last_rehearsal(&self, user: &str, workspace: Uuid) -> Result<Option<View>> {
        let mut tx = self
            .start_transaction("BEGIN ISOLATION LEVEL REPEATABLE READ")
            .await?;
        let person = workspace_person(&mut tx, user, workspace).await?;
        person.require(Action::WorkspaceManage)?;
        let latest = sqlx::query_as::<_, (Uuid, i32, Json<Snapshot>)>(
            "SELECT id,version,state FROM agent_rehearsals WHERE workspace_id=$1 AND created_by=$2
             ORDER BY updated_at DESC, id DESC LIMIT 1",
        )
        .bind(workspace)
        .bind(person.id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(crate::write::database_error)?;
        tx.commit().await.map_err(crate::write::database_error)?;
        Ok(latest.map(|(id, version, Json(state))| state.view(id, version)))
    }
    pub async fn rehearse(&self, user: &str, input: Input) -> Result<View> {
        self.mutate(MutationActor::Person(user),async move |conn|{
            let Input{workspace_id,id,version,command}=input;
            let person=workspace_person(conn,user,workspace_id).await?;
            person.require(Action::WorkspaceManage)?;
            if id.is_nil()||version<0 {return Err(CoreError::InvalidInput.into());}
            if command==Command::Start {
                if version!=0 {return Err(CoreError::Conflict.into());}
                let state=Snapshot::start().map_err(|_|CoreError::InvalidInput)?;
                let result=sqlx::query("INSERT INTO agent_rehearsals(id,workspace_id,created_by,state)
                    VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING")
                    .bind(id).bind(workspace_id).bind(person.id).bind(Json(&state)).execute(conn).await?;
                if result.rows_affected()==0 {return Err(CoreError::Conflict.into());}
                return Ok(state.view(id,1));
            }
            let (actual,Json(state))=sqlx::query_as::<_,(i32,Json<Snapshot>)>(
                "SELECT version,state FROM agent_rehearsals
                 WHERE id=$1 AND workspace_id=$2 AND created_by=$3 FOR UPDATE")
                .bind(id).bind(workspace_id).bind(person.id)
                .fetch_optional(&mut *conn).await?.ok_or(CoreError::NotFound)?;
            if command==Command::Read {return Ok(state.view(id,actual));}
            if actual!=version {return Err(CoreError::Conflict.into());}
            let next=state.step(command).map_err(|_|CoreError::Conflict)?;
            let revision:i32=sqlx::query_scalar(
                "UPDATE agent_rehearsals SET state=$1,version=version+1,updated_at=now()
                 WHERE id=$2 AND workspace_id=$3 AND created_by=$4 AND version=$5 RETURNING version")
                .bind(Json(&next)).bind(id).bind(workspace_id).bind(person.id).bind(version)
                .fetch_one(conn).await?;
            Ok(next.view(id,revision))
        }).await
    }
}
