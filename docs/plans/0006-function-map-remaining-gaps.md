# 0006 · Plan the five functions no plan covered

- **Status:** approved for planning (owner, 2026-11-30: "yes plan the 5").
  Execution follows plan 0005's mode once its dependencies below have landed.
- **Who executes:** the local dev agent on the operator machine, one task per
  branch and PR. The planner (Claude) keeps this file current.
- **Reads first:** `AGENTS.md`, [plan 0004](0004-function-map-gaps-in-rust.md)
  (language table, rule N0), [plan 0005](0005-work-structure-planning-execution.md)
  (sidecar tables, fixed floor, bundle rule, stop list) and
  `architecture/README.md`.
- **Source:** the function-map review on `main` at `96fb2c4`. Of 86 catalog
  functions, these five were missing or partly present with no plan, and
  plan 0005 left their groups out. Plan 0005's named exclusions (single
  sign-on, native phone apps, invoicing, integrations) stay excluded.

| Task | Catalog function | Group | Today |
| --- | --- | --- | --- |
| G1 | `agent-memory-carries-across` | Agents | No |
| G2 | `building-agents-triggers-without` | Agents | No |
| G3 | `staffing-utilization-forecast` | Client and commercial | No |
| G4 | `deciding-which-work-fund` | Client and commercial | No |
| G5 | `dashboards-across-projects` | Reporting and communication | Partly: the brief shows totals |

## Rules for all five

Plan 0005's rules 1–5 apply unchanged: sidecar tables under their own Rust
path prefix, the organization as the boundary, the fixed floor (agent output
waits for a person), screens and agent read tools together, and every new
screen a lazy route that adds nothing to Today. In addition:

1. **Agents gain no path a person lacks.** Memory and triggers only shape what
   an agent reads or when a run starts. Every run's output still goes to
   review, and only a person moves a task to done.
2. **Money and capacity keep today's visibility.** A figure built from rates,
   costs or capacity is shown only to a role that can already read it
   (`finance:read`, or the person's own capacity).
3. **Decisions are recorded, not automated.** Scores and rankings inform a
   person; the decision is a person's audited action.

## Tasks

| Task | What | Tables | Module (route) | Rust / TypeScript | Who | Depends on |
| --- | --- | --- | --- | --- | --- | --- |
| G1 | Agent memory: short notes an agent proposes after a run (what worked, what the owner prefers). A person approves, edits or deletes each note; only approved notes are read by later runs of that agent in that organization. | `agent_memories` | Agents (`/api/agent-memory`) | Rust routes and read tool; TypeScript review list on the agent page | Agent proposes; the agent's supervisor or an admin approves | none |
| G2 | Build an agent without code: name, instructions, allowed tools (within the token's scopes) and triggers ("when a task enters this state or gets this label, start a run"). Triggers fire from `activity`, like plan 0005 E5. | `agent_definitions`, `agent_triggers` | Agents (`/api/agent-triggers`) | Rust routes and trigger evaluation in `taff-worker`; TypeScript builder screen | Admins; each fire rechecks the authority of the person who turned it on | plan 0005 E5 (automations) and C4 (`taff-worker`) |
| G3 | Staffing, utilization and forecast: per person per week, planned hours from task plans, logged hours and capacity; utilization as logged over capacity; a forecast of load and, for finance readers, cost. | none new (reads `member_capacity`, `task_plans`, `time_entries`, `member_rates`) | Planning (`/api/utilization`) | Rust read; TypeScript screen | Admins and finance readers see all; a person sees their own | plan 0005 T6 (capacity) |
| G4 | Decide which work to fund: proposals for new work in a collection, scored on value, cost, risk and the goals they serve; a ranked list; an admin records fund, defer or decline, with a reason. | `funding_proposals`, `funding_scores`, `funding_decisions` | Work structure (`/api/funding`) | Rust routes; TypeScript screen | Members propose; collection leads score; admins decide | plan 0005 W2 (collections), W3 (goals) |
| G5 | Dashboards across projects: a saved choice of widgets (tasks by status, risk and forecast, actual against budget, next milestone) over chosen projects, or every project the viewer can read. Every figure rereads with the viewer's access. Done in milestone 213; a team or collection scope follows W1 and W2. | `dashboards` (widgets and projects as arrays) | AI brief, Ask and suggestions (`/api/dashboards`) | Rust reads; TypeScript screen | Members and admins build their own and may share one with the organization; the owner, or an admin for a shared one, edits it; guests view shared ones. Closed to agents by rule: an agent already has each per-project read. | none |

## Order and releases

- G1 and G5 have no open dependency and go first, one release each or
  together.
- G3 follows plan 0005 T6, G4 follows W2 and W3, and G2 follows E5 and C4.

## Architecture placement (done with this plan)

- Planned concepts `agent_memory` (G1), `agent_definition` and
  `agent_trigger` (G2), `utilization` (G3, a view computed in Planning),
  `funding_proposal` (G4) and `dashboard` (G5) are in
  `scripts/architecture/ontology.ts`.
- The five routes are claimed in `scripts/architecture/modules.ts`, so each
  task already has its module.
- `scripts/architecture/benchmark.ts` marks each function "Planned: plan
  0006, G*n*".

## Stop and report

`AGENTS.md` "Stop and report" and plan 0005's list, plus: a memory note or
trigger that would let agent output skip review; a utilization or cost figure
shown to a role that cannot read it today; a funding decision taken without a
person; a dashboard widget that reads a project the viewer cannot open.

## Not in this plan

Plan 0005's exclusions. Learning across organizations. Agents that write
outside the review path. Automatic funding or staffing decisions.
