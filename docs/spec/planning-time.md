# Spec: Planning and time

Status: PT-1 through PT-7 implemented (milestones 222–229). PT-8 planned.

## Users and roles

| Role | Planned authority |
| --- | --- |
| Workspace admin | Use project planning and manage personal weekly capacity for workspace members. |
| Project or task editor (person) | Save baselines, set appetite and scope, move hill points and manage scenarios on authorized work. |
| Human team member | Plan the team's cycles. |
| Project reader or workspace member | Read according to the requirements below. |
| Agent | Scoped planning reads after A1c. Individual capacity, time entries and writes require a person. |

## Requirements

Path parameters appear in braces. Sidecars are scoped by `workspace_id`.
All actions below are checked through Rust `can`, with current resource
authority and same-workspace references. Agent reads shall require the
current workspace grant, `tasks:read` scope and task-read capability.
Reports shall apply resource access before aggregating. Finance and personal
rates are excluded from these routes and tools.

### Saved baselines (PT-1)

- PT-1.1 (T1) An organization admin, or the project's lead who is not a
  guest, shall save a named, immutable snapshot of the project's Gantt in
  one transaction: every task and milestone bar the live timeline shows,
  plus its unscheduled tasks with no dates. Names are 1 to 80 characters
  after trimming; a project keeps at most 100 baselines and a baseline at
  most 10,000 items. An archived project cannot be saved (409). There is no
  edit or delete (405).
- PT-1.2 (T1) Anyone who reads the project's timeline, guests included,
  shall list its baselines (newest first) and compare one with the live
  plan: start and finish variance in whole days per item, each item marked
  unchanged, moved, scheduled, unscheduled, added or removed, and a summary
  with the counts and the change of the project's last finish. Live items
  come first in timeline order, then removed items in snapshot order.
  Phases are not part of a snapshot.
- PT-1.3 (T1) Dates are civil dates in the organization's time zone at the
  moment of saving; the zone is stored with the baseline. Store
  `plan_baselines(id, workspace_id, project_id, name, time_zone,
  created_by, created_at)` and `plan_baseline_items(id, workspace_id,
  baseline_id, item_kind, source_id, label, start_date, finish_date,
  position)`. Items keep their identifier, label and dates after the live
  item is removed. Saving is audited on `plan_baselines`; item rows are
  written in the same transaction and not audited one by one. Routes:
  `GET /api/baselines?projectId=`, `POST /api/baselines`,
  `GET /api/baselines/{id}`.
- PT-1.4 (T1) The comparison shows under the project's timeline as a
  panel with a saved bar and a live bar per changed item; "only changes"
  is on by default. Agents read the project's baselines and the latest
  comparison through `projects.baselines.list` (`tasks:read`).

### Timeline over projects (PT-2)

- PT-2.1 (T2) `GET /api/timelines?workspaceId=` with exactly one of
  `projectIds` (comma-separated, 1 to 50), `teamId` or `collectionId` shall
  return one read-only Gantt. A team gives its projects; a collection gives
  its own and those of its active collections inside it, each once. The team
  or collection must be active and in the organization (404 otherwise).
  Projects are ordered as chosen, or by name for a team or collection; at
  most 50 are shown and `truncated` says more exist.
- PT-2.2 (T2) Anyone in the organization reads a list of projects, guests
  included, as each project's own timeline allows; a team's or a
  collection's timeline is not read by guests (403), as teams and
  collections are not. Archived projects and projects of another
  organization contribute no rows, names, counts or links.
- PT-2.3 (T2) Each project shows the bars, milestones, phases, risk and
  forecast of its own timeline model, without finance, and only the
  dependencies inside that project. Nothing is stored: every read uses the
  live plans. People read in their own time zone, as on a project's
  timeline; agents in the organization's.
- PT-2.4 (T2) Organizations → Timelines (`/orgs/timelines`) picks a team, a
  collection or a set of projects and draws them on one date axis that fits
  the width and scrolls past four pixels a day; each project links to its
  own timeline. Agents read the same view through `timelines.read`
  (`tasks:read`).

### Cycles (PT-3)

- PT-3.1 (T3) A cycle's planners are organization admins and the team's
  human members who are not guests; agents never plan. A planner shall
  create a cycle with a name (1–80 characters) and civil start and end
  dates (start ≤ end, at most 366 days), edit an open cycle with its
  version, and never overlap two cycles of one team. A team holds at most
  500 cycles; an archived team's cycles stay readable and take no writes.
- PT-3.2 (T3) A planner shall add a task to an open cycle only when the
  task's project is in the team and the planner may edit the task (admin
  or task owner). A task sits in at most one open cycle of a team (409).
  Removing a task is idempotent and works after its project leaves the
  team. The detail offers up to 200 candidates: open tasks of the team's
  active projects in no open cycle of the team that the reader may edit.
- PT-3.3 (T3) Closing a cycle with its version shall copy its unfinished
  (not done, not archived) tasks to a named open cycle of the same team.
  Unfinished tasks without a next cycle give 400; any task the planner
  cannot edit gives 403 with nothing changed. Retrying close with the same
  next cycle is a no-op that leaves one copy of each link; another next
  cycle gives 409. A closed cycle is read-only history and keeps its
  tasks; there is no delete.
- PT-3.4 (T3) Members who are not guests read a team's cycles (newest
  first) with task and done counts that leave archived tasks out; guests
  get 403. Agents read them through `cycles.list` (`teamId`, `tasks:read`).
- PT-3.5 (T3) Store `cycles(id, workspace_id, team_id, name, start_date,
  end_date, closed_at, carried_to_id, version)` and `cycle_tasks(id,
  workspace_id, cycle_id, task_id)` (migration 0058, audited). Rust routes:
  `GET/POST /api/cycles`, `GET/PATCH /api/cycles/{id}`,
  `PUT/DELETE /api/cycles/{id}/tasks/{task_id}` and
  `POST /api/cycles/{id}/close`. The page is Organizations → Cycles.

### Appetite and scope (PT-4)

- PT-4.1 (T4) The project's editors (a human admin, or the project's current
  lead who is not a guest, on a project that is not archived; the baseline
  save rule) shall set one appetite in whole days (1–1000) for the project
  and one per phase of the project, and change its days with its version.
  A second appetite for the same project or phase is 409. Setting or
  changing an appetite leaves every plan date as it is. Deleting a phase
  deletes its appetite; there is no other delete.
- PT-4.2 (T4) Editors shall mark the project's live tasks must-have or
  nice-to-have inside an appetite (at most 2000), change the mark, and
  remove a task; setting the same mark again and removing twice change
  nothing. A task of another project or an archived task is 400.
- PT-4.3 (T4) The forecast is read on the live plan in the organization's
  time zone. An appetite starts on its phase's start, or on the plan's
  first day for the project; it ends on the latest forecast finish of its
  scope, or of the whole plan while a project appetite has no scope. It
  reports the forecast days (both ends counted), the days over the
  appetite and when the must-have tasks finish. While it runs over, each
  nice-to-have task that is not done is flagged for review in the panel
  and on its Gantt bar. Archived tasks leave the scope.
- PT-4.4 (T4) Whoever reads the project's timeline (guests included) reads
  its appetites, the project's first and then by phase; agents read them
  through `projects.appetites.list` (`tasks:read`). Store `appetites(id,
  workspace_id, project_id, phase_id, days, version, created_by)` and
  `task_scope(id, workspace_id, appetite_id, task_id, importance,
  version)` (migration 0059, audited). Rust routes: `GET/POST
  /api/appetites`, `GET/PATCH /api/appetites/{id}` and `PUT/DELETE
  /api/appetites/{id}/tasks/{task_id}`.

### Hill positions (PT-5)

- PT-5.1 (T5) A project's hill holds its phases in order, then its parent
  tasks (live tasks of the project with at least one live subtask) by
  number, at most 500. Positions run from 0 to 100: below 50 the work is
  still being figured out, above 50 it is being done.
- PT-5.2 (T5) A phase's editors (a human admin, or the project's current
  lead who is not a guest; the baseline save rule) and a parent task's
  editors (`task:edit` for a person who is not a guest: an admin or the
  task's owner) append a point. Nothing moves on an archived project
  (409); agents never move. A task outside any project, without a live
  subtask, or both or neither target named is 400.
- PT-5.3 (T5) Points are only appended; there is no route to change or
  delete one. Deleting a phase or a task deletes its points. A target whose
  two latest points have the same position is flagged as not moved; a
  target with one point or none is not.
- PT-5.4 (T5) Whoever reads the project's timeline (guests included) reads
  its hill: each target's latest position, the flag, its point count and
  its latest 20 points, newest first. Agents read it through
  `projects.hill.list` (`tasks:read`). Store `hill_points(id, workspace_id,
  project_phase_id, task_id, position, moved_by, created_at)` with exactly
  one target (migration 0060, audited). Rust routes: `GET /api/hill-points`
  with exactly one of `projectId`, `phaseId` or `taskId`, and
  `POST /api/hill-points`.

### Capacity and weekly workload (PT-6)

- PT-6.1 (T6) A human workspace admin (`member_capacity:manage`, which is
  `workspace:manage`) shall record the hours a person is available in one
  workspace-local week, Monday to Sunday: 0 to 168 with at most two
  decimals. The editor accepts every 0.01-hour increment. The record carries a version: a write without one only
  creates, a write with one only changes that version, and anything else
  is a conflict (409). A week that does not start on Monday, hours out of
  range or an unknown field is invalid (400). A member who is not a person
  of an organization the admin belongs to is not found (404); a member,
  lead or guest who is not an admin is refused (403). Agents shall have no
  capacity route or tool.
- PT-6.2 (T6) `member_capacity:read` follows the time-entry rule: an admin
  reads every person of the organization, by name, never an agent; anyone
  else, a guest included, reads only their own weeks, and asking for
  another person is refused (403). A read shows 1 to 12 weeks (6 by
  default) from the Monday of a given day, or of the organization's
  today. Each week keeps its units apart: available hours (or not set),
  planned task-days and the count of tasks behind them, and logged hours.
  A task-day is one calendar day of an open planned task (not done, not
  archived, its plan and project not archived) inside the week; it counts
  for the task's worker when the worker is a person, else for its owner,
  so the person it counts for may read it. Logged hours are the person's
  own time entries dated in the week. Results omit rates and entry notes.
  Authority follows the role at each request: a demoted admin reads only
  themselves.
- PT-6.3 (T6) Store `member_capacity(id, workspace_id, member_id,
  week_start_date, available_hours, version, created_at, updated_at)`,
  unique by member and week, the week a Monday (migration 0061, audited,
  cascading with the member). Workload has no table and reads task plans
  and time entries. Rust routes: `GET /api/capacity?workspaceId=&from=&weeks=&memberId=`
  and `PUT /api/capacity/{member_id}/weeks/{week_start_date}`. The page is
  Organizations → Capacity (`/orgs/capacity`), open to every person.

### Compare plan scenarios (PT-7)

- PT-7.1 (T7) Human project editors with `scenario:manage` shall save
  a named set of proposed changes to task start/duration and dependency
  links. With `scenario:read`, human project editors shall compare
  finish, critical path and authorized weekly load with the live plan.
  Comparison shall leave live plan rows and task dates intact.
  Compare scheduled tasks using inclusive calendar days. A successor starts
  no earlier than the day after its last predecessor finishes. Reject cycles.
  Count open task-days Monday to Sunday with PT-6 attribution and visibility.
  Save up to 100 changes per proposal and 100 proposals per project. Names
  contain 1–80 characters after trimming. PATCH requires the current version.
  A stale version or a proposal that no longer compares returns 409.
- PT-7.2 (T7) A scoped agent able to read the project and authorized by
  `scenario:read` shall see the scenario label, visible changes, finish
  and critical-path comparison. Omit capacity, personal load, private
  time and any plan item the agent cannot read.
  Expose this projection through `projects.scenarios.list` with the current
  workspace binding and tasks:read. Return null for an invalid comparison.
- PT-7.3 (T7) Store `scenarios(id, workspace_id, project_id, name,
  created_by, version, archived_at)` and `scenario_changes(id, workspace_id,
  scenario_id, position, item_kind, item_id, operation, before_version, payload)`.
  Use `GET/POST /api/scenarios`, `GET/PATCH /api/scenarios/{id}` and
  `GET /api/scenarios/{id}/comparison`.

### Apply and undo scenarios (PT-8)

- PT-8.1 (T7b) A human project editor with `scenario:apply` shall apply a
  scenario after checking every change against current edit authority and
  live versions. Save all edits, preimages, resulting versions and one
  audit record in one transaction. Any stale, invalid or denied edit
  rejects the entire apply.
- PT-8.2 (T7b) With `scenario:undo`, a human project editor retaining
  authority on every affected resource shall restore the recorded plan
  atomically. An intervening edit shall reject undo. The apply receipt
  shall be an audit reference and retain sufficient preimages for undo.
  Use `POST /api/scenarios/{id}/apply` and
  `POST /api/scenarios/{id}/undo` with no new table. Agents retain the
  PT-7 projection and have no apply, undo or preimage read.

## Non-functional

- Sidecars use the existing transactional audit and `taff_changes` helper.
  T7b uses the authoritative Rust planning write path from Wave C.
- Date math uses existing civil-date conventions. Lists paginate after
  access filtering. Screens are lazy in en, zh-CN and zh-HK and add no
  initial Today JavaScript.

## Out of scope

- Automatic rescheduling, staffing decisions on behalf of a person, agent
  writes and cross-workspace timelines.

## Acceptance

| Requirement | Planned evidence |
| --- | --- |
| PT-1 | `backend/crates/taff-api/tests/plan_baselines.rs`, `e2e/plan-baselines.spec.ts` |
| PT-2 | `backend/crates/taff-api/tests/combined_timeline.rs`, `e2e/timelines.spec.ts` |
| PT-3 | `backend/crates/taff-api/tests/cycles.rs`, `e2e/cycles.spec.ts` |
| PT-4 | `backend/crates/taff-api/tests/appetites.rs`, `e2e/plan-appetites.spec.ts` |
| PT-5 | `backend/crates/taff-api/tests/hill_points.rs`, `e2e/plan-hill.spec.ts` |
| PT-6 | `packages/schemas/src/capacity.test.ts`, `backend/crates/taff-api/tests/member_capacity.rs`, `e2e/member-capacity.spec.ts` |
| PT-7 | `backend/crates/taff-db/src/scenario_engine.rs`, `backend/crates/taff-api/tests/scenarios.rs`, `e2e/plan-scenarios.spec.ts` |
| PT-8 | Planned scenario apply and undo tests |

## Open decisions

None.

## Sources

- [ADR 0035](../adr/0035-work-model.md)
- [Plan 0005](../plans/0005-work-structure-planning-execution.md)
- [Time tracking](time-tracking.md)
- [Project profiles](projects.md)
- [Wave A design](../agent-goal-plan-0005-wave-a-architecture.md)
- [AU4 milestone](../milestones/204-plan-0005-au4.md)
- [Changelog](../../CHANGELOG.md)
