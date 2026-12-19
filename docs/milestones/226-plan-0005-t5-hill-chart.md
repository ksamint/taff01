# 226 · Plan 0005 T5: hill chart

Owner, 2026-12-19: "Continue with T5".

- A project's timeline shows a hill chart above the appetite panel: each
  phase and parent task is a numbered dot (left: figuring it out, right:
  getting it done). Editors record a position with a slider; every move
  is kept with who made it, and a dot whose last two positions match is
  flagged as not moved (hollow outline and a tag).
- Agents read it via `projects.hill.list`; 54 tools.
- Rust: `GET /api/hill-points` (`projectId`, `phaseId` or `taskId`) and
  `POST /api/hill-points` (Caddy → taff-api-rs). Migration 0060 adds
  `hill_points` only, audited, append-only. Function map: hill chart now
  yes (66 yes, 7 partly, 13 no).

Decisions taken (overrule any):
1. Phases move by the baseline rule (admin or the project's lead, not a
   guest); parent tasks by `task:edit` (admin or owner), not a guest.
2. A parent task is a live task of the project with a live subtask; it
   leaves the hill while it has none, and its history comes back with it.
3. Positions are 0–100 in steps the slider sets to 5; 50 is the top.
4. Guests read the hill as they read the timeline. History shows 20.
5. In Chinese the chart is 进展坡图 / 進展坡圖: 山 and 摸 are not in the
   bundled font.

Validation (this container):
- `cargo test -p taff-api --test hill_points` (roles, guests, outsiders,
  archived project, bad targets, stale flag, history cap, parent leaving
  and returning, authority lost, phase delete, audit): pass. Workspace:
  63 binaries, 95 tests, fmt, clippy: pass.
- `pnpm test` on a newly created test database: 2473 passed. Cause of the
  drift seen in 224–225: `db:migrate` backfills default agents into
  organizations earlier test runs left in a test database.
- `pnpm lint`, per-package tsc: clean. e2e en / zh-CN / zh-HK: hill 3/3;
  timeline, baselines, appetites, phases 24/24.

Not run: full e2e, full `pnpm check` (release head), deploy.
Next: T6 (capacity and weekly workload).
