# Plan 0005 Wave A — Architecture upgrade for the work model

Status: complete ([AU6 milestone](milestones/205-plan-0005-au6.md)).
Plan: [0005](plans/0005-work-structure-planning-execution.md),
which holds the four mechanisms, the five rules and the task table. This file
is the prompt and the design for each Wave A task.

Owner, 2026-11-28: "write the wave A goal and prompt with no gate, upgrade
plan for agent with no gate". Wave A changes tooling and documents only. It
adds no table, route, screen or tool, and it deploys nothing.

## Prompt (paste to the agent)

```text
Goal: plan 0005 Wave A. Work through
docs/agent-goal-plan-0005-wave-a-architecture.md on main from top to bottom
without stopping. Plan 0005 lists the tasks AU1 to AU6. Owner 2026-11-28:
"no gate". Do not wait for review or approval and do not print NEEDS-DECISION
for anything in that file. Where something is unclear, pick the option closest
to the design, write it in the milestone, and keep going.
TypeScript and Markdown only. No table, migration, route, screen, MCP tool,
Caddy or compose change, and no deploy. One task per branch and PR from the
latest main. Run the fast checks in "Execution mode" and merge yourself on
green. This runs beside the plan 0004 queue: rebase on main before each merge.
Only the AGENTS.md hard limits and the stops in that file stop you.
Print one STATUS: line per merged task.
```

## Execution mode

- **No decision stops and no review waits.** The agent merges its own PRs.
- **Per PR (fast checks):** `pnpm lint`, `pnpm typecheck`, the script tests
  (`vitest run scripts`), `pnpm arch:check` and `pnpm arch:benchmark --check`.
  The PR body carries the table, marked "fast checks (plan 0005 mode)".
- **No release and no deploy.** No runtime reads these files.
- **Order:** AU1 → AU2 → AU3 → AU5 → AU4 → AU6. AU5 follows plan 0004 H1 if
  H1 is still open, because both edit `scripts/architecture/modules.ts`.
- Each task keeps a milestone of at most 40 lines.

## Design per task

### AU1 · Target model
- `scripts/architecture/ontology-types.ts`: a thing gains
  `planned?: { plan: string; task: string }`. Today `missing: true` means
  "asked about, not in the data". Planned means "decided, not built yet".
  A planned thing has no storage and carries its plan task.
- `scripts/architecture/omv-model.ts`: a planned thing becomes an OMV object
  with kind "planned" and its plan task. No new object type in
  `scripts/omv/repo-o.ts` unless the engine needs one; the engine keeps
  importing nothing from this repository.
- `scripts/architecture/ontology.ts`: add the things below. `org_group`
  changes from missing to planned. `subproject` stays missing.
- `architecture/domain.c4`: the same levels with the `planned` relationship,
  and the correction: a project phase exists since v0.2.29 and is still
  described as not modelled.
- Run `pnpm arch:gen` and `pnpm arch:map`; commit `architecture/omv.json` and
  `generated/modules.c4`. Update the test that lists the missing things.

| Thing id | Title | Tier | Part of | Task |
| --- | --- | --- | --- | --- |
| `team` | Team | 1 | organization | W1 |
| `org_group` | Group of organizations | 1 | system | W4 |
| `collection` | Collection of projects (initiative or portfolio) | 2 | organization | W2 |
| `goal` | Goal | 2 | organization | W3 |
| `task-project` | Task in a further project | 2 | task | W5 |
| `field-definition` | Field definition | 2 | organization | W6 |
| `field-value` | Field value | 2 | task | W6 |
| `project-template` | Project template | 2 | organization | W7 |
| `workflow-state` | Named state | 2 | team | E2 |
| `task-review` | Review of a person's work | 2 | task | E4 |
| `intake-form` | Request form | 2 | organization | E6 |
| `intake-request` | Request | 2 | intake-form | E6 |
| `workflow-rule` | Rule on a change of state | 4 | organization | E3 |
| `automation` | Automation | 4 | organization | E5 |
| `plan-baseline` | Plan baseline | 5 | project | T1 |
| `cycle` | Cycle | 5 | team | T3 |
| `appetite` | Appetite | 5 | project | T4 |
| `hill-point` | Hill position | 5 | project-phase | T5 |
| `member-capacity` | Capacity | 5 | member | T6 |
| `scenario` | Scenario | 5 | project | T7 |
| `document` | Document | 6 | organization | E1 |
| `multi-timeline` | Timeline over several projects | 8 | organization | T2 |
| `workload` | Workload by week | 8 | organization | T6 |

Choose each thing's kind from the existing eight; the two in tier 8 are views.

### AU2 · Every gap points at its place
`scripts/architecture/benchmark.ts`: for each of the 21 functions, `where`
names its planned thing (`concept:<id>`) and the note ends with the plan task,
for example "Planned: plan 0005, W1." The mark does not change. A `partial`
keeps its present evidence and adds the planned thing. Then
`pnpm arch:benchmark`, and commit `docs/benchmark/function-map.md`.
Do not edit `.claude/skills/func-map/`: its canonical copy is in ksaskill01.
If the page needs to show "planned" differently, record that as a follow-up.

### AU3 · ADR 0035, the work model
One decision record. Number 0034 is reserved for the `/mcp` front of plan
0004 A1b. It holds: the four mechanisms; the five rules of plan 0005
(sidecar tables, the organization as the boundary, the fixed floor, screens
and agent reads together, the bundle limit); the nine decisions of plan 0005
with the alternative each one rejects; and why Wave D waits for the task
writes in Rust. Plans 0001 and 0004 gain one link each.

### AU5 · Modules and reserved paths
`scripts/architecture/modules.ts` gains three modules with no table yet, and
`planning` gains paths. Each new module joins a lane in `GROUPS`
(`scripts/architecture/focus.ts`).

| Module | Holds | Reserved path prefixes |
| --- | --- | --- |
| `structure` | Teams, collections, goals, groups of organizations, a task in further projects, fields, templates | `/api/teams`, `/api/collections`, `/api/goals`, `/api/org-groups`, `/api/task-projects`, `/api/fields`, `/api/project-templates` |
| `workflow` | Named states, rules, review of a person's work, automations, requests | `/api/workflow-states`, `/api/workflow-rules`, `/api/task-reviews`, `/api/automations`, `/api/intake` |
| `documents` | Documents | `/api/documents` |
| `planning` (existing) | Baselines, cycles, appetite, hill, capacity, scenarios, the timeline over several projects | `/api/baselines`, `/api/timelines`, `/api/cycles`, `/api/appetites`, `/api/hill-points`, `/api/capacity`, `/api/scenarios` |

Place the new modules before `projects` and `tasks` in the list, and anchor
every pattern with `(/|$)` so none takes a neighbour's path. Test: a fixture
route under each reserved prefix resolves to its module.

### AU4 · Three specs before code
With the `module-spec` skill, each at most 200 lines, status "planned, plan
0005", registered in `SPEC_MODULES`:

| Spec | Module | Requirement prefix | Functions |
| --- | --- | --- | --- |
| `docs/spec/work-structure.md` | `structure` | WS | W1 to W7 |
| `docs/spec/planning-time.md` | `planning` | PT | T1 to T7b |
| `docs/spec/workflow.md` | `workflow`, `documents` | WF | E1 to E6 |

Each requirement is numbered and testable, names who may do it and who may
read it, and carries the plan task. Each spec has non-functional limits, an
out-of-scope list and an acceptance table that names the test file each
requirement will get. The specs are the design that Waves B and D build from,
so they state for every function: its tables and columns, its routes, the
`can` action, what an agent may read, and what stays closed.

### AU6 · Where the new levels open from
`docs/spec/client-navigation.md` gains the entry points for teams,
collections, goals, cycles, documents, the request queue and automations, on
phone and desktop. No new top-level tab. Each is a lazy route. Check the
result against the findings of plan 0003, which removed entries for the same
reason.

## Stop and report

`AGENTS.md` "Stop and report", plus: a task that needs a table, a route, a
screen or a proxy change; an import from the repository into `scripts/omv/`;
an edit to the func-map skill.

## Out of scope

Waves B, C and D. Their prompt is in plan 0005 and is pasted separately,
because those waves deploy.
