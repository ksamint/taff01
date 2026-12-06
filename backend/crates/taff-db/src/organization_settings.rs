//! The organization's own settings (spec workspaces.md WS-TZ). Today that is
//! the time zone time tracking dates entries in. Anyone in the organization
//! but a guest reads it; only a human admin changes it. A change is audited
//! by the `workspaces_audit` trigger, as every write to `workspaces` is.
use crate::{Db, MutationActor, task_criteria::person, write::database_error};
use sqlx::PgConnection;
use taff_contract::{OrganizationSettings, OrganizationSettingsEdit};
use taff_domain::{Action, Actor, CoreError, Resource, Result, Role, can};
use uuid::Uuid;

fn workspace(workspace_id: Uuid) -> Resource {
    Resource {
        workspace_id: Some(workspace_id.to_string()),
        ..Resource::default()
    }
}

fn reads(actor: &Actor, workspace_id: Uuid) -> bool {
    actor.role != Role::Guest && can(Some(actor), Action::WorkspaceRead, &workspace(workspace_id))
}

/// The canonical IANA name for `zone`, matched ignoring case as `Intl` does.
/// Fixed offsets are refused: an organization's zone follows daylight saving.
pub fn canonical_time_zone(zone: &str) -> Result<&'static str> {
    if zone.is_empty() || zone.len() > 100 {
        return Err(CoreError::InvalidInput);
    }
    chrono_tz::TZ_VARIANTS
        .iter()
        .find(|known| known.name().eq_ignore_ascii_case(zone))
        .map(|known| known.name())
        .ok_or(CoreError::InvalidInput)
}

async fn settings(
    connection: &mut PgConnection,
    workspace_id: Uuid,
) -> Result<OrganizationSettings> {
    let time_zone: String = sqlx::query_scalar("SELECT time_zone FROM workspaces WHERE id = $1")
        .bind(workspace_id)
        .fetch_optional(connection)
        .await
        .map_err(database_error)?
        .ok_or(CoreError::NotFound)?;
    Ok(OrganizationSettings {
        workspace_id,
        time_zone,
    })
}

impl Db {
    pub async fn organization_settings(
        &self,
        user_id: &str,
        workspace_id: Uuid,
    ) -> Result<OrganizationSettings> {
        let mut transaction = self.begin().await?;
        let (_, actor) = person(&mut transaction, user_id, workspace_id).await?;
        if !reads(&actor, workspace_id) {
            return Err(CoreError::Forbidden);
        }
        let result = settings(&mut transaction, workspace_id).await?;
        transaction.commit().await.map_err(database_error)?;
        Ok(result)
    }

    /// An admin sets the organization's time zone. Entries already logged keep
    /// the day they were given.
    pub async fn edit_organization_settings(
        &self,
        user_id: &str,
        workspace_id: Uuid,
        input: OrganizationSettingsEdit,
    ) -> Result<OrganizationSettings> {
        let time_zone = canonical_time_zone(&input.time_zone)?;
        self.mutate(MutationActor::Person(user_id), async move |connection| {
            let (_, actor) = person(connection, user_id, workspace_id).await?;
            if !reads(&actor, workspace_id) {
                return Err(CoreError::Forbidden.into());
            }
            if !can(
                Some(&actor),
                Action::WorkspaceManage,
                &workspace(workspace_id),
            ) {
                return Err(CoreError::Forbidden.into());
            }
            sqlx::query(
                "UPDATE workspaces SET time_zone = $2, updated_at = now()
                 WHERE id = $1 AND time_zone IS DISTINCT FROM $2",
            )
            .bind(workspace_id)
            .bind(time_zone)
            .execute(&mut *connection)
            .await?;
            Ok(settings(connection, workspace_id).await?)
        })
        .await
    }
}

#[cfg(test)]
mod tests {
    use super::canonical_time_zone;

    #[test]
    fn accepts_iana_names_in_any_case_and_refuses_the_rest() {
        assert_eq!(
            canonical_time_zone("Asia/Hong_Kong").unwrap(),
            "Asia/Hong_Kong"
        );
        assert_eq!(
            canonical_time_zone("asia/hong_kong").unwrap(),
            "Asia/Hong_Kong"
        );
        assert_eq!(canonical_time_zone("UTC").unwrap(), "UTC");
        assert_eq!(
            canonical_time_zone("Asia/Calcutta").unwrap(),
            "Asia/Calcutta"
        );
        for bad in [
            "",
            "+08:00",
            "Mars/Olympus",
            "Asia/Hong_Kong\0",
            &"A".repeat(101),
        ] {
            assert!(canonical_time_zone(bad).is_err(), "{bad:?}");
        }
    }
}
