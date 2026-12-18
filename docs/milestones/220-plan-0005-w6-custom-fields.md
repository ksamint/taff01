# 220 · Plan 0005 W6: custom fields

Owner, 2026-12-18: "dev till W6 and launch web app for taff".

- An admin defines fields on `/orgs/fields` (from Organizations) for tasks or
  for projects: text, number, date, choice, person or yes/no. Rename, edit
  choices (every choice keeps its id; archive instead of delete), archive and
  restore; target and type never change. Active names are unique per target.
- Values show in task detail and on the project timeline, loaded lazily with
  them. A task's owner or an admin sets a task's values (`task:edit`); an
  admin sets a project's (`project:manage`, as for phases). Members read;
  guests see nothing. Archived fields and choices stay on existing values.
- Agents read through `tasks.fields.list` (needs edit on the task, as for
  criteria) and `projects.fields.list` (`tasks:read`); catalog 48 tools.
- Rust: migration 0055 (`field_definitions`, `field_values`, audited; values
  go with their task or project), `/api/fields` routes, Caddy → api-rs.
- Function map: custom fields now yes (61/86 yes).

Decisions taken (overrule any):
1. People read values as for collections and goals (anyone but a guest);
   the spec's "follow the task read" for guests is left out: guests get none.
2. Project values need `project:manage` (admin), not the project lead.
3. Values are last-write-wins; the version only counts writes.
4. zh: 義 is not in the bundled font, so the hint says 设定 / 設定.

Validation (this container):
- `cargo test -p taff-api --test fields` (every type, every role, demotion,
  archived fields and choices, foreign targets, audit): pass. Full
  `cargo test --workspace` (51 binaries), fmt and clippy `-D warnings`: pass.
- `pnpm test`: 2473 passed, 3 skipped. `pnpm lint` and per-package tsc: clean.
- e2e en / zh-CN / zh-HK: fields 3/3; task-detail, task-criteria, timeline,
  goals, collections 27/27 (timeline needed `pnpm db:seed` locally first).

Not run: build, perf budget, full e2e, full `pnpm check` (release head).
Next: release v0.2.36 (W2, W3, W6) from the deploy machine.
