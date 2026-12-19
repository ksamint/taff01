# 224 · Plan 0005 T3: cycles per team

Owner, 2026-12-19: "Continue with T3".

- Organizations → Cycles (`/orgs/cycles`): pick a team, create a cycle
  (name, start, end), add the team's tasks, edit it, and close it by moving
  unfinished tasks into the next open cycle. Closed cycles stay as history.
- Agents read a team's cycles via `cycles.list` (`teamId`); 52 tools.
- Rust: `GET/POST /api/cycles`, `GET/PATCH /api/cycles/{id}`,
  `PUT/DELETE /api/cycles/{id}/tasks/{task_id}`, `POST
  /api/cycles/{id}/close` (Caddy → taff-api-rs). Migration 0058 adds
  `cycles` and `cycle_tasks` only, both audited. Function map: cycles now
  yes (64 yes, 8 partly, 14 no).

Decisions taken (overrule any):
1. Planners are admins and the team's human members who are not guests
   (a guest listed in a team cannot plan); agents never plan.
2. Only tasks of the team's projects that the planner may edit (admin or
   task owner) can be added; a task sits in one open cycle of a team.
3. A team's cycles never overlap; a cycle lasts at most 366 days; at most
   500 cycles per team.
4. Close needs a next open cycle when tasks are unfinished and is
   all-or-nothing on edit rights; a retry with the same next cycle is a
   no-op, another next cycle is 409.
5. A closed cycle is read-only history, never deleted. An archived team's
   cycles take no writes. Counts skip archived tasks.

Validation (this container):
- `cargo test -p taff-api --test cycles` (roles, guests, outsiders, dates,
  overlap, candidates, one open cycle, version, close 400/403/retry,
  history, member leaving the team, audit): pass. Full `cargo test
  --workspace` (59 binaries, 91 tests), fmt, clippy: pass.
- `pnpm test`: 2472 passed, 1 failed: a 20 s timeout in
  `token-policy.integration.test.ts` that fails on main too (test database
  grown to 3,447 organizations); recheck on a fresh database at release.
- `pnpm lint`, per-package tsc: clean. e2e en / zh-CN / zh-HK: cycles 3/3;
  teams, collections, timelines, organization-default, -time-zone 15/15.

Not run: full e2e, full `pnpm check` (release head), deploy.
Next: T4 (appetite and scope).
