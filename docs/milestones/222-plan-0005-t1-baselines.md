# 222 · Plan 0005 T1: saved baselines

Owner, 2026-12-18: "Continue with T1".

- An admin or the project's lead saves a named baseline of the project's
  Gantt (task and milestone bars plus unscheduled tasks) from a panel under
  the timeline. Anyone who reads the timeline picks a baseline and sees,
  per item, saved and live bars, start and finish variance in days and
  whether it moved, was added, removed, scheduled or unscheduled, with the
  change of the project's last finish. "Only changes" is on by default.
- Agents read through `projects.baselines.list` (`tasks:read`); catalog 50.
- Rust: migration 0057 (`plan_baselines` audited, `plan_baseline_items`),
  `/api/baselines` routes, Caddy → taff-api-rs. The snapshot reuses the
  Rust timeline model, so it matches what the chart shows. Function map:
  saved baselines now yes (62 yes, 8 partly, 16 no).

Decisions taken (overrule any):
1. Save authority: admin, or the project's lead if not a guest (the spec
   said "project editor"; projects have no other editor role in Rust yet).
2. Readers match the timeline, guests included.
3. Dates are civil dates in the organization's zone, stored per baseline.
4. Baselines are immutable with no delete; at most 100 per project.
5. Only `plan_baselines` is audited, not each item row.
6. Phases are left out; variance is a panel under the chart, not an
   overlay on the main Gantt.

Validation (this container):
- `cargo test -p taff-api --test plan_baselines` (roles, lead loss, demoted
  admin, guest lead, live changes, 405, bad input, audit): pass. Full
  `cargo test --workspace` (55 binaries, 87 tests), fmt, clippy: pass.
- `pnpm test`: 2473 passed, 3 skipped. `pnpm lint`, per-package tsc: clean.
- e2e en / zh-CN / zh-HK: plan-baselines 3/3, timeline 15/15,
  project-health-updates, project-phases, fields, states 9/9.
- Caught here: placed above the chart, the panel pushed the phone Gantt
  below the fold; it now sits under the chart.

Not run: full e2e, full `pnpm check` (release head), deploy.
Next: T2 (timeline over projects).
