use std::time::Duration;

use chrono::Utc;
use taff_domain::{CoreError, Result};

pub(crate) async fn allowed(client: Option<&redis::Client>, key: &str, limit: u64) -> Result<bool> {
    let client = client.ok_or(CoreError::LimiterUnavailable)?;
    let minute = Utc::now().timestamp().div_euclid(60);
    let bucket = format!("mcp:rl:{key}:{minute}");
    let (count,) = tokio::time::timeout(Duration::from_secs(2), async {
        let mut connection = client.get_multiplexed_async_connection().await?;
        redis::pipe()
            .atomic()
            .cmd("INCR")
            .arg(&bucket)
            .cmd("EXPIRE")
            .arg(&bucket)
            .arg(90)
            .arg("NX")
            .ignore()
            .query_async::<(u64,)>(&mut connection)
            .await
    })
    .await
    .map_err(|_| CoreError::LimiterUnavailable)?
    .map_err(|_| CoreError::LimiterUnavailable)?;
    Ok(count <= limit)
}
