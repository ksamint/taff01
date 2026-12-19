# 225 · Plan 0005 T4: appetite and scope

Owner, 2026-12-19: "Continue with T4".

- A project's timeline gets an appetite panel under the chart: days for
  the whole project or a phase, tasks marked must-have or nice-to-have,
  the forecast against the appetite and the days over. While it runs
  over, unfinished nice-to-have tasks are flagged in the panel and their
  Gantt bars get a dashed outline. No plan date ever moves.
- Agents read it via `projects.appetites.list`; 53 tools.
- Rust: `GET/POST /api/appetites`, `GET/PATCH /api/appetites/{id}`,
  `PUT/DELETE /api/appetites/{id}/tasks/{task_id}` (Caddy → taff-api-rs).
  Migration 0059 adds `appetites` and `task_scope` only, both audited.
  Function map: appetite now yes (65 yes, 7 partly, 14 no).

Decisions taken (overrule any):
1. Editors are those who save baselines: an admin or the project's lead
   who is not a guest. Guests read appetites as they read the timeline.
2. One appetite per project and per phase, 1–1000 days, no delete; a
   deleted phase takes its appetite with it.
3. A project appetite without scope reads the whole plan; a phase
   appetite starts on the phase's start and reads only its scope.
4. Forecasts use the organization's time zone, as baselines do.
5. In Chinese, must-have is 关键 / 關鍵 (必须 is not in the bundled font).

Validation (this container):
- `cargo test -p taff-api --test appetites` (roles, guests, outsiders,
  archived project, days, phases, scope rules, forecast and over days,
  review flags, version, plan dates kept, idempotent scope, authority
  lost, phase delete, audit): pass. Workspace: 61 binaries, 93 tests,
  fmt, clippy: pass.
- `pnpm test` on a freshly migrated test database: 2473 passed. The shared
  local test database fails 6 core tests on main too (extra default
  agents, token-policy timeout): drift from earlier runs, not this change.
- `pnpm lint`, per-package tsc: clean. e2e en / zh-CN / zh-HK: appetites
  3/3; timeline, baselines, phases, timelines 24/24.

Not run: full e2e, full `pnpm check` (release head), deploy.
Next: T5 (hill chart).
