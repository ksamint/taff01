# Spec: Work structure

Status: plan 0005. Teams (WS-3) shipped with W1, collections (WS-4) with W2, goals (WS-5) with W3 and custom fields (WS-8) with W6; the rest is planned. Change this contract in the same commit as its implementation.

## Users and roles

| Role | Planned authority |
| --- | --- |
| System administrator | Manage organization groups. Group reads still filter by the reader's memberships. |
| Workspace admin | Manage teams, collections, goals and field definitions. Save and use templates. |
| Non-guest member | Read teams and goals. Collection leads, goal owners and project leads receive only their listed write permissions. |
| Guest | Project- or task-derived reads only when the underlying resource is visible. |
| Agent | Scoped reads after A1c, including current workspace grant and task-read capability. All writes require a person. |

## Requirements

Identifiers in braces are path parameters. Organization-scoped requests shall
resolve one active workspace before evaluating the named Rust `can` action.
`workspace_id` keys every organization-scoped sidecar. Related rows shall
belong to that workspace. Agent reads apply the corresponding action and
underlying resource checks, omit protected finance and private people data,
and recheck scope and grants on each call.

### Teams (WS-3)

Shipped in plan 0005 W1 (migration 0052). `team:manage` is the Rust
`workspace:manage` action (a human admin) and `team:read` is `workspace:read`
for anyone but a guest; both are rechecked against the current role in every
transaction. No action was added to the shared permission list.

- WS-3.1 (W1) A human workspace admin shall create and update teams, set a
  lead, manage memberships and assign projects to one team each. Team
  assignment shall never change project or task authority. Names are trimmed,
  1–80 characters, and unique among the organization's active teams ignoring
  case (a duplicate is a conflict). An edit carries the team's `version`; a
  stale version is a conflict. Archiving hides a team from the list and stops
  roster and project changes; restoring it is an edit.
- WS-3.2 (W1) A non-guest workspace reader shall see team names, lead,
  membership and the team's projects that are not archived. The agent read
  `teams.list` returns the active teams of its organization with lead, member
  ids and project ids, and needs `tasks:read`. A guest shall have no team
  directory: the list is forbidden and one team is not found.
- WS-3.3 (W1) Store `teams(id, workspace_id, name, lead_member_id, version,
  archived_at)`, `team_members(id, workspace_id, team_id, member_id)` and
  `project_teams(id, workspace_id, project_id, team_id)`, each audited. Use
  `GET/POST /api/teams`, `GET/PATCH /api/teams/{id}`, and `PUT/DELETE` on
  `/api/teams/{id}/members/{member_id}` and `/api/teams/{id}/projects/{project_id}`
  (Caddy routes them to api-rs). A member is a person or agent of the
  organization who is not a guest; a member or project of another
  organization, or an archived project, is invalid input. Adding a project
  moves it from any other team.
- WS-3.4 (W1) A designated lead shall be a human team member. A lead who
  leaves the team stops being its lead (a foreign key from the lead to the
  roster enforces it).
- WS-3.5 (W1) The screen is `/orgs/teams`, its own lazy route opened from the
  Organizations page for anyone but a guest; admins edit there. It follows
  changes through the realtime family `teams`.

### Collections (WS-4)

Shipped in plan 0005 W2 (migration 0053). `collection:read` is the Rust
`workspace:read` action for anyone but a guest, as for teams. `collection:manage`
is `workspace:manage` (a human admin) or the collection's current lead while
the lead is a person who is not a guest; both are rechecked against the current
role in every transaction. No action was added to the shared permission list.

- WS-4.1 (W2) A human admin shall create a collection, of kind initiative or
  portfolio, at the top or inside an active collection, and choose its lead: a
  person of the organization who is not a guest, or none. Admins and the
  current lead may rename it, change its kind, move it and link or unlink
  projects; only an admin changes the lead, archives or restores. A move
  needs the right to manage the new parent too. Nesting allows at most three
  levels and rejects cycles, archived or foreign parents and archived or
  foreign projects. Names are trimmed and 1–80 characters. An edit carries the
  collection's `version`; a stale version is a conflict. Archiving is refused
  while an active collection is inside it; an archived collection takes no
  links and is hidden from the list.
- WS-4.2 (W2) A non-guest member or admin, and an agent with `tasks:read`
  through `collections.list`, shall see the organization's active
  collections with kind, parent, lead, directly linked projects that are not
  archived and a roll-up over the collection and its active descendants,
  counting each project once: projects, tasks that are not archived, tasks
  done, tasks overdue (not done, due time passed) and projects by the health
  of their latest update (on track, at risk, off track, without an update). A
  guest shall have no collection directory: the list is forbidden and one
  collection is not found. A project may belong to several collections. A
  collection grants no project or task authority.
- WS-4.3 (W2) Store `collections(id, workspace_id, kind, name, parent_id,
  lead_member_id, version, archived_at)` and `collection_projects(id,
  workspace_id, collection_id, project_id)`, each audited. A lead who leaves
  the organization is cleared by the database. Use `GET/POST
  /api/collections`, `GET/PATCH /api/collections/{id}` and `PUT/DELETE
  /api/collections/{id}/projects/{project_id}` (Caddy routes them to api-rs).
- WS-4.4 (W2) The screen is `/orgs/collections`, its own lazy route opened
  from the Organizations page for anyone but a guest. It shows the collections
  as a tree with each one's kind, progress and projects at risk, and follows
  changes through the realtime family `collections`.

### Goals (WS-5)

Shipped in plan 0005 W3 (migration 0054). `goal:read` is `collection:read`:
the Rust `workspace:read` action for anyone but a guest. `goal:manage` is the
goal's current owner while the owner is a person who is not a guest, or a
human admin (`workspace:manage`); both are rechecked against the current role
in every transaction. No action was added to the shared permission list.

- WS-5.1 (W3) A person of the organization who is not a guest shall create a
  goal and own it. The owner or an admin shall rename it, change its unit
  (0–24 characters), starting value and target, record measurements with an
  optional note (0–280 characters), link and unlink active collections and
  projects that are not archived, archive and restore it. Only an admin hands
  a goal to another owner, who must be a person who is not a guest. Names are
  trimmed and 1–120 characters. Values are finite numbers within ±10¹²; the
  start and the target differ. An edit carries the goal's `version`; a stale
  version is a conflict. An archived goal takes no measurement or link and is
  hidden from the list. A goal starts at its starting value; its current value
  is its newest measurement. Linking twice and unlinking an absent link change
  nothing; a goal has at most 50 links.
- WS-5.2 (W3) A non-guest member or admin, and an agent with `tasks:read`
  through `goals.list`, shall see the organization's active goals with owner,
  unit, start, target, current value, when it was measured and the links whose
  collection or project is not archived, each with its name. People read the
  newest 100 measurements of a goal with who recorded them. A guest shall have
  no goal directory: the list is forbidden and one goal is not found. A goal
  grants no project or collection authority.
- WS-5.3 (W3) Store `goals(id, workspace_id, owner_member_id, name, unit,
  start_value, target_value, version, archived_at)`, `goal_links(id,
  workspace_id, goal_id, collection_id, project_id)` with exactly one target,
  and `goal_updates(id, workspace_id, goal_id, member_id, value, note,
  created_at)`, each audited. An owner or a measurer who leaves the
  organization is cleared by the database; the measurements stay. Use
  `GET/POST /api/goals`, `GET/PATCH /api/goals/{id}`, `POST
  /api/goals/{id}/links`, `DELETE /api/goals/{id}/links/{link_id}` and
  `GET/POST /api/goals/{id}/updates` (Caddy routes them to api-rs). The screen
  is `/orgs/goals`, its own lazy route opened from the Organizations page for
  anyone but a guest; it follows changes through the realtime families
  `goals` and `goal-updates`.

### Groups of organizations (WS-6)

- WS-6.1 (W4) Only a human system administrator with `org_group:manage` shall
  create, rename or archive groups and change their organization links.
- WS-6.2 (W4) A signed-in person with `org_group:read` shall see groups
  containing their current active organizations and only those organizations'
  roll-up data. Omit a group with zero visible organizations and exclude
  hidden rows from counts. Agents shall have no cross-organization group tool.
- WS-6.3 (W4) Store `org_groups(id, name, version, archived_at)` and
  `org_group_workspaces(group_id, workspace_id)`. Use `GET/POST /api/org-groups`,
  `GET/PATCH /api/org-groups/{id}` and `PUT/DELETE` on
  `/api/org-groups/{id}/organizations/{workspace_id}`.

### Further projects (WS-7)

- WS-7.1 (W5) A human shall add or remove a further project only with
  `task_project:manage`, checked against current edit authority on both
  resources. Links must be unique and exclude the home project. Authority,
  finance and cost follow the home project. No link grants a task read.
- WS-7.2 (W5) People and scoped agents with `task_project:read` shall see a
  link only if they can see both endpoints. An added project's list shall
  omit tasks the reader cannot open. Archived endpoints do not appear.
- WS-7.3 (W5) Store `task_projects(workspace_id, task_id, project_id)`. Use
  `GET /api/task-projects` filtered by task or project and `PUT/DELETE
  /api/task-projects/{task_id}/{project_id}`.

### Custom fields (WS-8)

Shipped in plan 0005 W6 (migration 0055). `field:define` is `workspace:manage`
(a human admin). `field:set` is `task:edit` on a task (an admin or the task's
owner) and `project:manage` on a project (an admin), as for project phases.
`field:read` is `collection:read` for people (anyone but a guest); an agent
reads a task's fields when it may edit the task, as for acceptance criteria,
and a project's fields with `tasks:read`. Every check reads the current role
in the same transaction. No action was added to the shared permission list.

- WS-8.1 (W6) A human admin shall define text, number, date, choice, person
  or yes/no fields for tasks or for projects, rename them, edit a choice
  field's choices, archive and restore them. A field's target and type never
  change. Names are trimmed, 1–60 characters and unique among a target's
  active fields regardless of case (a clash is a conflict). A choice field
  has 1–50 choices with unique labels of 1–40 characters and at least one
  that is not archived; an edit sends every existing choice again (archive
  one instead of dropping it) and new choices get an id. An edit carries the
  field's `version`; a stale version is a conflict.
- WS-8.2 (W6) A person with `field:set` on a task or a project that is not
  archived shall set or clear a value of an active field of its target. Values
  are checked against the type: text 1–500 characters (trimmed), a finite
  number within ±10¹², a calendar date `YYYY-MM-DD`, the id of a choice that is
  not archived, the id of a person of the organization, or `true`/`false`. An
  archived field takes no new value but its values stay readable and may be
  cleared; an archived choice stays on its values. Anyone in the organization
  but a guest reads a task's or a project's fields: the active definitions of
  its target, archived ones that still hold a value there, and the values.
  A guest, another organization or an unknown target finds nothing.
- WS-8.3 (W6) Store `field_definitions(id, workspace_id, target_kind, name,
  value_type, choices, version, archived_at)` and `field_values(id,
  workspace_id, definition_id, task_id, project_id, value, version)` with one
  target and one value per definition and target, each audited; deleting a
  task or project deletes its values. Use `GET/POST /api/fields`, `GET/PATCH
  /api/fields/{id}`, `GET /api/fields/values?taskId=…|projectId=…` and
  `PUT/DELETE /api/fields/{id}/values/{target_id}` (Caddy routes them to
  api-rs), and the agent read tools `tasks.fields.list` and
  `projects.fields.list`. The screen `/orgs/fields` is its own lazy route
  opened from the Organizations page for anyone but a guest; values show on
  the task detail and on the project timeline, loaded with them, and follow
  the realtime families `fields` and `field-values`.

### Project templates (WS-9)

- WS-9.1 (W7) An admin or human project lead with `project_template:save`
  shall save an authorized project's phases, milestones, tasks, dependencies
  and fields as a versioned blueprint. Template snapshots shall exclude
  finance, runs, linked private content and references outside the project.
- WS-9.2 (W7) An admin or human lead with `project_template:apply` shall
  create a project from an authorized template in one transaction. The copy
  shall get new identifiers and valid remapped links. A validation failure
  shall leave no partial project.
- WS-9.3 (W7) Non-guest members and scoped agents with
  `project_template:read` shall see template metadata. A human admin or
  source project lead who retains access may read the blueprint. Metadata
  shall omit task content and values. Store `project_templates(id,
  workspace_id, source_project_id, name, blueprint, created_by, version,
  archived_at)`. Use `GET/POST /api/project-templates`,
  `GET /api/project-templates/{id}` and `POST /api/project-templates/{id}/apply`.

## Non-functional

- Rust sidecar writes shall share a transaction with the audit record and
  `taff_changes`. Sidecar reads shall keep compatible Node contracts.
- Lists shall use bounded pages. Filtering by authority shall occur before
  counts and pagination. Browser screens shall load lazily and ship in en,
  zh-CN and zh-HK with no additional Today JavaScript.
- Acceptance tests shall cover the lowest allowed role, revoked authority and
  cross-workspace references. Agent tools shall be read-only.

## Out of scope

- Private teams, cross-workspace project linking, project hierarchies and
  agent writes.

## Acceptance

| Requirement | Evidence (planned where the file does not exist yet) |
| --- | --- |
| WS-3 | `backend/crates/taff-api/tests/teams.rs`, `e2e/teams.spec.ts` |
| WS-4 | `backend/crates/taff-api/tests/collections.rs`, `e2e/collections.spec.ts` |
| WS-5 | `backend/crates/taff-api/tests/goals.rs`, `e2e/goals.spec.ts` |
| WS-6 | `backend/crates/taff-api/tests/org_groups.rs`, `e2e/org-groups.spec.ts` |
| WS-7 | `backend/crates/taff-api/tests/task_projects.rs`, `e2e/task-projects.spec.ts` |
| WS-8 | `backend/crates/taff-api/tests/fields.rs`, `e2e/fields.spec.ts` |
| WS-9 | `backend/crates/taff-api/tests/project_templates.rs`, `e2e/project-templates.spec.ts` |

## Open decisions

None.

## Sources

- [ADR 0035](../adr/0035-work-model.md)
- [Plan 0005](../plans/0005-work-structure-planning-execution.md)
- [Agent access](agent-access.md)
- [Wave A design](../agent-goal-plan-0005-wave-a-architecture.md)
- [AU4 milestone](../milestones/204-plan-0005-au4.md)
- [W2 milestone](../milestones/218-plan-0005-w2-collections.md)
- [Changelog](../../CHANGELOG.md)
