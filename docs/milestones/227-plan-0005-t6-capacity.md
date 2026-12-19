# 227 · Plan 0005 T6: capacity and weekly workload

Owner, 2026-12-19: "Continue with T6".

- Organizations → Capacity (`/orgs/capacity`): one row per person, one
  column per organization-local week (six by default, Earlier / Later /
  This week). Each cell keeps its units apart: hours available, planned
  task-days (and the task count) and hours logged. Admins type the hours
  in the cell; anyone else reads their own row.
- Rust: `GET /api/capacity` and `PUT /api/capacity/{member}/weeks/{monday}`
  (Caddy → taff-api-rs). Migration 0061 adds `member_capacity` only,
  audited, versioned. No MCP tool (spec PT-6.1); 54 tools. Function map:
  capacity planning now yes (67 yes, 6 partly, 13 no).

Decisions taken (overrule any):
1. Setting hours is admin only, including one's own; a person, lead or
   guest reads only their own weeks, as time entries already work.
2. A task-day is a calendar day, weekends included, of an open planned
   task; it counts for the worker if a person, else the owner. Done or
   archived tasks, archived plans and archived projects do not count.
3. Hours are 0–168 with two decimals; a read shows 1–12 weeks.
4. Logged hours above the hours available show in the danger colour; no
   other judgement of load is made.
5. In Chinese the page is 人员容量 / 人員容量; 旁, 边 and 占 are not in
   the bundled font.

Validation (this container):
- `cargo test -p taff-api --test member_capacity` (roles, guest, outsider,
  agent and foreign members, weeks split, worker vs owner, done, archived
  task, plan and project, versions, bad input, demotion, audit, no notes or
  rates): pass. Workspace: 65 binaries, 97 tests, fmt, clippy: pass.
- `pnpm test` on a newly created test database: 2473 passed. `pnpm lint`,
  per-package tsc: clean.
- e2e en / zh-CN / zh-HK: capacity, cycles, organization time zone and
  time tracking 12/12; screenshots on a phone.

Not run: full e2e, full `pnpm check` (release head), deploy.
Next: T7 (compare plan scenarios).
