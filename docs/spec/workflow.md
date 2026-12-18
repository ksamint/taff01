# Spec: Workflow and documents

Status: plan 0005. Named states (WF-2.1 to WF-2.3) shipped with E2; the rest is planned. Change this contract in the same commit as its implementation.

## Users and roles

| Role | Planned authority |
| --- | --- |
| Workspace admin | Define states and rules, administer automations and maintain intake forms. |
| Human team lead | Define team states and transition rules for that team and its projects. |
| Human member | Write authorized documents. Task owners can request reviews, named reviewers can decide, and team members can decide intake requests. |
| Guest | Read authorized project documents and available forms, submit a request and read their own receipt. |
| Agent | Scoped reads after A1c. No reviewer authority, automation configuration, intake queue access or writes. |

## Requirements

Paths are relative to the API origin. All sidecars use `workspace_id` and
same-workspace resource references. Every action below runs through Rust
`can`. Agent reads require the matching action, current workspace grant,
`tasks:read` scope and task-read capability. Private note bodies and
administrative data shall be excluded from agent projections.

### Documents (WF-1)

- WF-1.1 (E1) A non-guest person with `document:write` shall create and
  update Markdown in their organization or a project they can read. Saving
  shall append an immutable revision and reject an edit made against a
  stale version. `document:link` shall require task edit authority and
  access to the document.
- WF-1.2 (E1) `document:read` shall let project readers, including guests,
  read project documents and the versions of those documents. A workspace
  document shall require non-guest workspace access. Scoped agents shall
  read authorized title, Markdown and revision history. A task link
  shall neither override document access nor expose a hidden task.
- WF-1.3 (E1) Store `documents(id, workspace_id, project_id, title,
  revisions, created_by, version, archived_at)` with nullable project
  and append-only revision bodies, and `document_links(workspace_id,
  document_id, task_id)`. Use `GET/POST /api/documents`,
  `GET/PATCH /api/documents/{id}`, `GET /api/documents/{id}/revisions/{version}`
  and `PUT/DELETE /api/documents/{id}/tasks/{task_id}`. Revisions capture
  Markdown, author, version and creation time.

### Named states (WF-2)

Shipped in plan 0005 E2 (migration 0056). `workflow_state:manage` is a human
admin (`workspace:manage`) or the current lead of the team that holds the
states or that the project belongs to; `workflow_state:read` is
`workspace:read` for anyone but a guest; `workflow_state:set` is `task:edit`.
No action was added to the shared permission list; each is rechecked against
the current role, team lead and project team in every transaction.

- WF-2.1 (E2) A human workspace admin or the current lead of the team shall
  add, rename, reorder, archive and restore ordered states for a team or for
  one of the team's projects inside `todo`, `in_progress`, `needs_review` or
  `done`. A project state applies to its own project; a team state applies to
  the team's projects while the project stays in that active team. Names are
  trimmed, 1–40 characters, and unique among the scope's active states of one
  status ignoring case (a duplicate is a conflict); a scope keeps at most 30
  states per status. An edit carries the state's `version` and a `position`
  among the states of its scope and status; a stale version is a conflict.
  The status of a state never changes. An archived team or project takes no
  state changes (a conflict). Only an admin manages the states of a project
  that is in no team.
- WF-2.2 (E2) A human who may edit the task shall give it one active state
  of the task's current status that applies to its project; any other state
  is invalid input. Clearing is idempotent. A state never moves a task
  between statuses: the task shows its state only while the state is active,
  in the task's current status and still applies to its project, so a status
  change, an archive or a project leaving its team hides it and the reverse
  shows it again. Anyone in the organization but a guest reads the states of
  a team or project and a task's state; a guest or a person of another
  organization is told it does not exist. The agent read
  `projects.states.list` returns the active states that apply to a project,
  in status and position order, and needs `tasks:read`; agents cannot write.
- WF-2.3 (E2) Store `workflow_states(id, workspace_id, team_id, project_id,
  category, name, position, version, archived_at)` with exactly one scope and
  `task_states(id, workspace_id, task_id, state_id, version)`, one row per
  task, both audited and removed with their team, project or task. Use
  `GET /api/workflow-states?teamId=|projectId=` (the scope's states, its
  team's active states for a project, and whether the reader manages them),
  `POST /api/workflow-states`, `GET/PATCH /api/workflow-states/{id}` and
  `GET/PUT/DELETE /api/workflow-states/tasks/{task_id}` (Caddy routes them to
  api-rs). The screen is `/orgs/states`, its own lazy route opened from the
  Organizations page for anyone but a guest; the task's state is picked in
  task detail. Both follow the realtime families `workflow-states` and
  `task-state`.
- WF-2.4 (E2b) The board and filters shall display authorized named states
  by category. Scoped agents shall read state IDs, labels and categories
  for readable tasks without gaining state-write access. E2b adds no table
  or write route. It extends the E2 agent projection to task reads and filters.

### Added transition conditions (WF-3)

- WF-3.1 (E3) A human workspace admin or eligible team lead with
  `workflow_rule:manage` shall add role, field-value and checked-criterion
  conditions to a transition. Rust shall require both the existing checks
  and all active conditions on every entry point before it writes. A
  failed condition shall leave the state and its audit history intact.
- WF-3.2 (E3) `workflow_rule:read` shall show the fixed rules and
  authorized additional conditions to task readers. Scoped agents may see
  the conditions relevant to readable tasks, omitting rules' private field
  values and reviewer-only evidence.
- WF-3.3 (E3) Store `workflow_rules(id, workspace_id, team_id, project_id,
  from_category, to_category, from_state_id, to_state_id, conditions,
  enabled, version, updated_by)` with one scope. Optional state references
  shall agree with that scope and the associated category. Use
  `GET/POST /api/workflow-rules` and `GET/PATCH /api/workflow-rules/{id}`.

### Review of a person's work (WF-4)

- WF-4.1 (E4) A human task owner with `task_review:request` shall request a
  review of their work from a different, authorized person. Only the
  named reviewer with current `task_review:decide` authority shall approve
  or request changes in the existing review screen. The Rust write
  shall enforce the existing guards for any task status transition.
- WF-4.2 (E4) The owner and reviewer retaining task access, and workspace
  admins with access, shall read the review and its decision through
  `task_review:read`. Scoped agents may read only a review's status on a
  readable task. Review notes, identities and decision actions are closed
  to the agent tool. Agent-deliverable review retains its own fixed checks.
- WF-4.3 (E4) Store `task_reviews(id, workspace_id, task_id,
  requested_by, reviewer_id, status, request_note, decision_note,
  created_at, decided_at, version)`. Use `GET/POST /api/task-reviews`,
  `GET /api/task-reviews/{id}` and `POST /api/task-reviews/{id}/decision`.
  Concurrent decisions shall settle a pending review at most once.

### Automations (WF-5)

- WF-5.1 (E5) A human workspace admin with `automation:manage` shall
  configure and enable a rule with an activity trigger, conditions and an
  action from the registered human action set. A run shall recheck the
  enabling person's current authority for the actual action and resource.
  Run actions shall follow the same fixed workflow and review guards.
- WF-5.2 (E5) The worker shall deduplicate each rule and triggering
  activity, carry the depth of an automation chain, and stop after depth
  three or when the workspace's configured rate limit is reached. The
  activity audit shall name the rule and enabling person and record the
  outcome. Revoked permission shall prevent any further mutation.
- WF-5.3 (E5) `automation:read` shall limit rule details and run history to
  human workspace admins. Store `automations(id, workspace_id, name,
  trigger, conditions, action, enabled_by, enabled, version)` and
  `automation_runs(id, workspace_id, automation_id, trigger_activity_id,
  depth, outcome, audit_activity_id, created_at)`. Use
  `GET/POST /api/automations`, `GET/PATCH /api/automations/{id}` and
  `GET /api/automations/{id}/runs`. Agents shall have no rule or run tool.

### Intake forms and queue (WF-6)

- WF-6.1 (E6) Human workspace admins with `intake_form:manage` shall build
  forms from active field definitions and assign a receiving team.
  Signed-in workspace members and guests with `intake_request:submit` shall
  submit to an available form. The server shall validate answers against
  the published form version and return the submitter's receipt.
- WF-6.2 (E6) With `intake_request:read`, the submitter shall read their own
  requests and human receiving-team members shall read the team queue.
  A human team member with `intake_request:decide` shall accept into a task
  they are authorized to create or decline, atomically. Retrying an
  acceptance shall return the same linked task.
- WF-6.3 (E6) An available form is readable through `intake_form:read`
  by authorized human submitters. Scoped agents may read available form
  names and field types. Agents shall have no answers, personal metadata,
  requests or queue access. No intake read or submit is public.
- WF-6.4 (E6) Store `intake_forms(id, workspace_id, team_id, name, fields,
  published, version)` and `intake_requests(id, workspace_id, form_id,
  form_version, form_snapshot, submitted_by, answers, status, task_id,
  decided_by, created_at, decided_at, version)`. Use
  `GET/POST /api/intake/forms`, `GET/PATCH /api/intake/forms/{id}`,
  `GET/POST /api/intake/requests`, `GET /api/intake/requests/{id}`
  and `POST /api/intake/requests/{id}/decision`.

## Non-functional

- Rust sidecar mutations use transactional audit and `taff_changes`; Wave D
  uses the authoritative Rust work-item path. Markdown rendering shall
  strip unsafe HTML and URLs. Read authority applies before paging and
  counts, including in the queue and review history.
- All screens are lazy and localized in en, zh-CN and zh-HK. Today gains
  no initial JavaScript. Test the lowest allowed role, foreign scope,
  revoked authority and the agent review floor.

## Out of scope

- Public submissions, live co-editing, arbitrary automation code,
  configuration that weakens fixed checks, or agent writes.

## Acceptance

| Requirement | Evidence (planned where not yet built) |
| --- | --- |
| WF-1 | `backend/crates/taff-api/tests/documents.rs`, `e2e/documents.spec.ts` |
| WF-2 | `backend/crates/taff-api/tests/workflow_states.rs`, `e2e/workflow-states.spec.ts` |
| WF-3 | `backend/crates/taff-api/tests/workflow_rules.rs`, `e2e/workflow-rules.spec.ts` |
| WF-4 | `backend/crates/taff-api/tests/task_reviews.rs`, `e2e/task-reviews.spec.ts` |
| WF-5 | `backend/crates/taff-api/tests/automations.rs`, `e2e/automations.spec.ts` |
| WF-6 | `backend/crates/taff-api/tests/intake.rs`, `e2e/intake.spec.ts` |

## Open decisions

None.

## Sources

- [ADR 0035](../adr/0035-work-model.md)
- [Plan 0005](../plans/0005-work-structure-planning-execution.md)
- [Agent access](agent-access.md)
- [Wave A design](../agent-goal-plan-0005-wave-a-architecture.md)
- [AU4 milestone](../milestones/204-plan-0005-au4.md)
- [Changelog](../../CHANGELOG.md)
