# 0005 · Map Work structure, Planning and time, and Execution into Taff

- **Status:** approved for execution with no gate (owner, 2026-11-28:
  "workstructure, Planning and time, and Execution and workflow we should plan
  all into plan, prepare archi upgrade first", then "upgrade plan for agent
  with no gate"). Wave A is complete. See "Execution mode" for the Wave B–D
  prompt and its starting conditions.
- **Who executes:** the local dev agent on the operator machine. The planner
  (Claude) updates this file on a branch, and the agent adopts it in its own PRs.
- **Reads first:** `AGENTS.md`, [plan 0001](0001-rust-backend-port.md),
  [plan 0004](0004-function-map-gaps-in-rust.md) with its language table and
  rule N0, and `architecture/README.md`.
- **Source:** `docs/benchmark/function-map.md` on `main` at `d5bc030`. The
  three groups hold 41 functions. Taff has 20, has 5 partly and lacks 16.
  This plan closes those 21.

| Group | Functions | Yes | Partly | No |
| --- | --- | --- | --- | --- |
| Work structure | 17 | 9 | 1 | 7 |
| Planning and time | 11 | 4 | 2 | 5 |
| Execution and workflow | 13 | 7 | 2 | 4 |

## The shape of the upgrade

Twenty-one functions built one by one would give Taff 21 special cases. They
reduce to four mechanisms. Wave A puts the four into the architecture model
before any table exists, so every function has a place in Taff first.

| Mechanism | What it adds to the model | Functions it carries |
| --- | --- | --- |
| **Levels** | Team inside an organization; collection of projects (initiative or portfolio, nesting); goal; group of organizations; a task shown in more than one project | 6 |
| **Typed extensions** | Field definitions and values; project templates; request forms; documents | 4 |
| **Time structures** | Baseline, cycle, appetite, hill position, capacity, scenario; one timeline over several projects | 7 |
| **Workflow** | Named states inside the four fixed statuses; rules on a change of state; automations; review of a person's work | 4 |

Rules that hold for all four:

1. **Sidecar tables.** A new fact about a task or a project lives in its own
   table keyed by that id, under its own Rust path prefix (rule N0). No new
   column on a row a Node route writes.
2. **The organization stays the boundary** of data and permission. A team
   groups work and carries settings; it hides nothing. A group of
   organizations shows a person only the organizations they already belong to.
3. **Fixed floor.** The four statuses remain as categories and their built-in
   rules remain in code. Configuration may add a condition and may never
   remove one. Agent output still waits for a person.
4. **Screens and agent reads ship together.** Once plan 0004 A1c has landed,
   each function's PR carries its read tool for agents, unless the function
   is closed to agents by rule. No write tool is in this plan.
5. **Bundle.** Today ships 197,853 of 204,800 gzip bytes (milestone 184).
   Every new screen is its own lazy route and adds nothing to Today.

## Execution mode

The mode of plan 0004 applies to every wave: no decision stops, no review
waits, one task per branch and PR, the agent merges on the fast checks, one
full `pnpm check` on each release head and on every proxy switch, then the
deploy with automatic rollback. The `AGENTS.md` hard limits and the stops
below still stop the agent. Where a decision below is open, the agent takes
the plan's choice and records it; it does not wait.

There are two prompts, because only the second one deploys:

1. **Wave A:** in the
   [Wave A goal](../agent-goal-plan-0005-wave-a-architecture.md). It may be
   pasted at once and runs beside the plan 0004 queue.
2. **Waves B to D:** below. Pasting it is the owner's word to start, and it
   covers every release of those waves.

```text
Goal: plan 0005 Waves B, C and D. Work through
docs/plans/0005-work-structure-planning-execution.md on main in its stated
order without stopping. Start only when Wave A is merged and plan 0004 has
v0.2.33 in production; if either is not true, print one STATUS: line that
says which, and finish that first. The design of each function is its spec
from Wave A (work-structure.md, planning-time.md, workflow.md) and ADR 0035.
Owner 2026-11-28: "no gate". Do not wait for review or approval and do not
print NEEDS-DECISION for anything in the plan; take the plan's decision,
write it in the milestone, and keep going.
Backend in Rust (backend/crates), screens and tests in TypeScript. Never widen
a Node route or a row a Node route writes (rule 1). Each function ships its
screens, its read tool for agents, its spec change, its architecture placement
and its function-map mark in one PR. Merge yourself on green fast checks.
Release every three or four functions, from v0.2.34: one full `pnpm check` on
the release head, then deploy with docs/runbooks/deploy.md. Wave C follows
plan 0001's gates: the full check for every proxy switch.
Only the AGENTS.md hard limits and the plan's stops stop you.
Print one STATUS: line per merged task and per deploy.
```

## Wave A · Architecture upgrade (tooling and documents, no deploy)

| ID | Task | Language | Acceptance |
| --- | --- | --- | --- |
| AU1 | Target model. Add each new concept to `scripts/architecture/ontology.ts` and `architecture/domain.c4` as planned, with its relations to organization, project and task. Correct what is stale: phases exist since v0.2.29 and are still drawn as not modelled. | TypeScript | `pnpm arch:gen`, `pnpm arch:map` and `pnpm arch:check` pass; the map shows the new levels |
| AU2 | Map every gap. In `scripts/architecture/benchmark.ts` each of the 21 functions names its planned object in `where`. The mark stays as it is until the function ships (plan 0004 F3). | TypeScript | `pnpm arch:benchmark --check` passes; no function of the three groups has an empty "Where in Taff" |
| AU3 | Decision record: ADR 0035, the work model, with the four mechanisms, the five rules above and the decisions below. | Markdown | One ADR; plans 0001 and 0004 link to it |
| AU4 | Specs before code, with the `module-spec` skill: `work-structure.md`, `planning-time.md` and `workflow.md`, each with numbered requirements, roles and an acceptance table that names tests still to be written. | Markdown | `architecture.test.ts` places the three specs |
| AU5 | New function modules in `scripts/architecture/modules.ts` (`structure`, `workflow`, `documents`; planning and time join `planning`), with the path prefixes of Waves B and D reserved. | TypeScript | The placement test fails for a route under a reserved prefix that no module claims |
| AU6 | Navigation design for the new levels in `client-navigation.md`: where teams, collections, goals, cycles and documents open from, on phone and desktop, without a new top-level tab. | Markdown | Reviewed against plan 0003's findings; no route added to Today |

## Wave B · Functions that need no port (Rust sidecars, TypeScript screens)

Each is one PR in the plan 0004 form: handler in `taff-api`, rule in
`taff-domain`, queries in `taff-db`, writes through the R0.4 helper, screens
in three locales, spec, placement and function-map mark. The first PR of the
wave turns the Rust prefixes in Taff's own Caddyfile into one named matcher
with a path list, so a function adds one path.

| ID | Catalog id | Task | Tables | Who |
| --- | --- | --- | --- | --- |
| W1 | `teams-inside-organization-settings` | Teams with members; a project may belong to a team. Done in milestone 214. | `teams`, `team_members`, `project_teams` | Admins edit; members read |
| W2 | `initiatives-efforts-advance-goals`, `portfolios-projects-managed-reported` | Collections of projects, kind initiative or portfolio, nesting to three levels, with a roll-up of progress and risk. Done in milestone 218. | `collections`, `collection_projects` | Admins and the collection lead edit; project readers read |
| W3 | `goals-measure-target` | Goals with a unit, start, target and current value, linked to collections and projects. Done in milestone 219. | `goals`, `goal_links`, `goal_updates` | The goal owner updates; members read |
| W4 | `level-above-organization` | A named group of organizations for roll-up reading | `org_groups`, `org_group_workspaces` | System administrators edit; a person sees only their own organizations in it |
| W5 | `task-several-projects` | A task shown in further projects. Its home project keeps authority and cost. | `task_projects` | Editors of both the task and the further project |
| W6 | `custom-fields` | Field definitions (text, number, date, choice, person, yes or no) for tasks and projects, and their values. Done in milestone 220. | `field_definitions`, `field_values` | Admins define; task and project editors set values |
| T1 | `saved-baseline-variance-against` | Save a baseline of a project's plan; show variance on the Gantt. Done in milestone 222. | `plan_baselines`, `plan_baseline_items` | Project editors save; readers see |
| T2 | `timeline-across-several-projects` | One Gantt over chosen projects, a team or a collection. Read only. Done in milestone 223. | none | Project readers, per project |
| T3 | `cycles-sprints-iterations` | Cycles per team: dates, tasks in the cycle, carry-over at the end. Done in milestone 224. | `cycles`, `cycle_tasks` | Team members plan; members read |
| T4 | `appetite-fix-time-vary` | An appetite in days on a project or phase; tasks marked must-have or nice-to-have; the Gantt flags scope to cut, not a date to move. Done in milestone 225. | `appetites`, `task_scope` | Project editors |
| T5 | `hill-chart-figuring-it` | A hill position per phase or parent task, moved by a person, with history; a dot that has not moved is flagged. Done in milestone 226. | `hill_points` | The task or phase editors |
| T6 | `workload-capacity-planning` | Hours a week per person; load by week from planned tasks and logged time. Done in milestone 227. | `member_capacity` | Admins see all; a person sees their own |
| T7 | `if-scenarios-before-committing` | A scenario holds plan changes and compares finish, critical path and load with the live plan. Live rows remain unchanged. Done in milestone 229. | `scenarios`, `scenario_changes` | Project editors |
| E1 | `documents-beside-work` | Documents on a project or an organization: versioned Markdown, linked from tasks | `documents`, `document_links` | Members write; readers of the project read |
| E2 | `configurable-states-team-project` | Named states inside each of the four statuses, per team or project. Display and grouping only in this wave. Done in milestone 221. | `workflow_states`, `task_state` | Admins and team leads define; task editors set |

## Wave C · The work-item core in Rust (plan 0001, reordered)

Wave D changes what happens when a task is created or changes status. Today
those writes are in Node, in several places: among them the task routes,
review, trusted review, `tasks.update`, `inbox.request_review` and
`runs.submit`. A rule that one of them can pass by is not a rule. So this
comes first:

| ID | Task | Acceptance |
| --- | --- | --- |
| C1 | Wave 1 reads for tasks, projects, members and Today | Zero replay differences in three locales, then the proxy switch |
| C2 | Wave 2 writes for tasks, planning and review | Identical `activity` rows and `taff_changes` events; the permission goldens pass |
| C3 | Wave 3 tools that write a task or its status, behind the `/mcp` front of plan 0004 | `pnpm mcp:smoke` passes against Rust for those tools |
| C4 | `taff-worker`: a Rust job process for new jobs only | Runs in production beside the Node worker; rollback is removing the service |

## Wave D · Functions that need one write path

| ID | Catalog id | Task | Tables | Who |
| --- | --- | --- | --- | --- |
| E3 | `rules-state-change-who` | The built-in rules shown on screen; added conditions per state change: role, fields filled, criteria ticked | `workflow_rules` | Admins and team leads; rule 3 holds |
| E4 | `review-deliverable-approve-request` | A person asks for review of their own task; a reviewer approves or asks for changes, on the existing review screen | `task_reviews` | The task owner asks; the named reviewer decides |
| E5 | `automations` | When this happens, if these hold, do that. Triggers come from `activity`; actions are the ones a person can take. | `automations`, `automation_runs` | Admins; each run is rechecked against the authority of the person who turned it on |
| E6 | `request-forms-intake-queues` | Request forms built from field definitions; a queue where a person accepts a request into a task or declines it | `intake_forms`, `intake_requests` | Signed-in members and guests submit; team members decide |
| W7 | `project-templates-blueprints` | Save a project as a template; create a project from one, with phases, milestones, tasks, dependencies and fields | `project_templates` | Admins and project leads |
| T7b | `if-scenarios-before-committing` | Apply a scenario to the live plan in one audited step, with undo | none new | Project editors |
| E2b | `configurable-states-team-project` | States in filters, the board and agent tools | none new | as E2 |

## Decisions this plan takes

The owner may overrule any of them at any time. The agent does not wait for
that: it builds the choice written here.

1. A team does not restrict who sees work (rule 2).
2. Initiative and portfolio are one object with a kind.
3. A task has one home project; cost, finance and the lead's authority
   follow the home project only.
4. The four statuses stay, as categories (rule 3).
5. An automation acts with the authority of the person who turned it on,
   stops at a depth of three and at a rate limit, and writes an audit row
   that names the rule.
6. No public request form. A form open to people outside the organization
   publishes outside the repository's present contract and needs its own
   decision.
7. Documents are versioned Markdown. No live co-editing.
8. Capacity is personal data: admins and the person, as for rates.
9. Agents read all of this and write none of it. An agent proposes through
   `suggestions.create`, and a person applies.

## Order and releases

- Wave A in any order; AU1 and AU2 first if run in sequence.
- Wave B, one release per three or four functions: W1 → W2 → W3 → W6 → E2 →
  T1 → T2 → T3 → T4 → T5 → T6 → T7 → W5 → W4 → E1.
- Wave C by plan 0001's own gates: the full `pnpm check` for every switch.
- Wave D: E3 → E4 → E6 → W7 → E5 → T7b → E2b.

## Stop and report

`AGENTS.md` "Stop and report" and plan 0004, plus: a function that needs a new
column on a Node-written row or a change in `packages/core`, `apps/api` or
`apps/worker`; a role that would see money, rates, capacity or another
organization's work that it cannot see today; a configuration that would let
agent output pass without a person; anything reachable without signing in.

Exception (owner, 2026-11-30: "yes allow test-only apps/api changes"): test
files in `apps/api` (`*.test.ts`, `*.integration.test.ts` and their fixtures)
may change when the Rust catalog or Rust routes grow, for example the A1c
read-catalog fixture when W1 registers `teams.list`. The pull request names
each such file. Any change to Node behaviour in `apps/api` still stops.

## Not in this plan

The other five groups of the function map. Single sign-on, native phone
apps, invoicing and integrations. Limits on subtask depth.
