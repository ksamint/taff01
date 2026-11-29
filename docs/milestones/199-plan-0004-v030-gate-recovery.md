# 199 · Plan 0004 v0.2.30 gate recovery

- The v0.2.30 browser run recorded two Rust timeline HTTP 500s, one local
  Caddy HTTP 502 on profile save, and a summary revoke test race.
- The summary test now observes the successful revoke response before
  reloading the anonymous link. The trace showed reload starting 29 ms
  after the DELETE request and before it committed.
- Move the transaction startup fix found in A2 ahead of the export.
  An isolated SQLx 0.8.6 trial reproduced SQLSTATE 25001 on the same
  connection 3/3 times after cancelling a request during PostgreSQL BEGIN.
  With the fix, all 3 trials preserved repeatable-read, read-only snapshots.
  The browser responses alone did not establish their SQLSTATE.
- No new route, migration, environment setting, Compose or Caddy change.
  The full release check still applies to the exact release tree.
