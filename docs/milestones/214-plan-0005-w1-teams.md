# 214 · Plan 0005 W1: teams

- An organization admin creates teams on `/orgs/teams` (opened from the
  Organizations page), renames them, sets a lead, adds and removes members
  (people and agents, never guests) and puts projects in a team. A project
  belongs to one team; adding it moves it. Archiving hides a team and stops
  roster changes; restoring is an edit. Edits carry a version; a stale one or
  a duplicate active name is a conflict.
- Members read every team; a guest has no team directory. A team hides
  nothing and grants nothing: no project or task authority changes.
- Agents read the organization's active teams through the new Rust MCP read
  tool `teams.list` (`tasks:read`; catalog 44 tools). No write path.
- Rust: tables `teams`, `team_members`, `project_teams` (migration 0052,
  audited; the lead is a foreign key into the roster, so a lead who leaves is
  cleared), `taff-db` `teams`, routes `/api/teams` (Caddy → api-rs; local
  rewrite). Shared schema `@taff/schemas` `team`; contract schema test.
- Decision taken (plan mode, no stop): `team:manage` and `team:read` are the
  existing Rust actions `workspace:manage` and `workspace:read` without
  guests. Adding them to `packages/core` permissions would change Node code,
  which plan 0005 stops on.
- Function map: `teams-inside-organization-settings` is "partly": settings
  per team start with named states (E2).
- Test-only `apps/api` changes under the plan 0005 exception: the MCP smoke
  round-trip passes only `workspaceId` to `teams.list`
  (`apps/api/scripts/mcp-round-trip.ts`), and
  `apps/api/src/mcp-tool-args.test.ts` checks organization-scoped reads
  without an id. That test had failed on `main` since milestone 212 added
  `agents.memory.list`; this fixes it.
- Tests: `backend/crates/taff-api/tests/teams.rs` (every write with the
  lowest role, guest, outsider, demoted admin, foreign and archived
  references, lead rules, versions, archive, audit); `e2e/teams.spec.ts`
  (admin builds, agent reads, member reads and follows live) in en, zh-CN
  and zh-HK.
- Spec: work-structure.md WS-3.
- Open decisions: none.
