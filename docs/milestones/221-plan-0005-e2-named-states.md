# 221 · Plan 0005 E2: named states

Owner, 2026-12-18: "Continue with E2".

- Admins and team leads name states inside the four fixed statuses for a
  team or a project on `/orgs/states` (from Organizations): add, rename,
  move up or down, archive, restore. A project uses its own states and its
  active team's; the board shows four columns, the team's as read-only.
- Task detail offers the active states of the task's current status for its
  project; the task's owner or an admin picks one (`task:edit`). A state
  never moves a task: it shows only while active, in the task's status and
  applicable to its project. Members read; guests see nothing.
- Agents read through `projects.states.list` (`tasks:read`); catalog 49 tools.
- Rust: migration 0056 (`workflow_states`, `task_states`, audited, removed
  with their team, project or task), `/api/workflow-states` routes, Caddy →
  api-rs. Function map: configurable states now partly (61 yes, 8 partly);
  the rest is planned as the view `state-board` (E2b).

Decisions taken (overrule any):
1. Guests get no states, as for teams, fields and goals (the spec's "task
   readers" would have included guests who read a task).
2. A project in no team: only an admin manages its states.
3. An archived state is hidden on tasks, not shown as archived; restoring it
   brings it back. Names are unique per scope and status, at most 30 each.
4. A task's state is last-write-wins; status changes stay in Node untouched.

Validation (this container):
- `cargo test -p taff-api --test workflow_states` (every role, lead loss,
  team move, status change, archive and restore, audit): pass. Full
  `cargo test --workspace` (53 binaries, 85 tests), fmt, clippy: pass.
- `pnpm test`: 2473 passed, 3 skipped. `pnpm lint`, per-package tsc: clean.
- e2e en / zh-CN / zh-HK: workflow-states 3/3, fields 3/3.

Seen, not caused here: React warns of a duplicate list key (a constant id)
on the fields and states e2e pages; follow-up to find its list.
Not run: full e2e, full `pnpm check` (release head).
Next: E2b waits on Wave C; Wave B continues with T1 (baselines).
