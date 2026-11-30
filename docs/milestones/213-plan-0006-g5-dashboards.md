# 213 · Plan 0006 G5: dashboards across projects

- A member or admin saves a dashboard: a name, one to four widgets (tasks by
  status, risk and forecast, actual against budget, next milestone) and up to
  50 projects, or none for every project they can read. Private by default;
  a shared one is visible to the whole organization and edited by its owner
  or an admin. Guests view shared dashboards and cannot create one.
- Every figure is read by the Rust API with the viewer's own access, through
  the same reads as the project screens (timeline model, milestones, project
  actual). Projects the viewer cannot read are counted as hidden; actual
  against budget appears only for roles that read finance today.
- Rust: table `dashboards` (migration 0051, audited), `taff-db` `dashboards`,
  routes `/api/dashboards` (Caddy → api-rs; local rewrite). Shared schema
  `@taff/schemas` `dashboard`; contract schema test.
- Screen: `/dashboards`, its own lazy route; entries in the desktop sidebar
  and on Me. Realtime families `dashboards` and `dashboard-data`.
- Closed to agents by rule (plan 0005 rule 4): an agent already has each
  per-project read.
- Tests: `backend/crates/taff-api/tests/dashboards.rs`; `e2e/dashboards.spec.ts`
  (build, read, live update) in en, zh-CN and zh-HK.
- Spec: projects.md PR-DB. Function map: `dashboards-across-projects` is now
  "yes". Plan 0006 G5 records one table instead of two.
- Open decisions: none.
