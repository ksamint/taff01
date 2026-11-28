# 0035 — Work structure, planning and workflow

Date: 2026-11-29. Status: accepted for architecture and planned for
implementation under [plan 0005](../plans/0005-work-structure-planning-execution.md).

## Context

The function map identifies 21 gaps in work structure, planning and time,
and execution and workflow. They share a handful of mechanisms. This
decision sets the model and the rules that apply to every implementation.
The ontology records planned concepts before storage exists.

| Mechanism | Model |
| --- | --- |
| Levels | Teams belong to organizations. Collections group projects. Goals link to projects and collections. Organization groups roll up work, and a task can appear in further projects. |
| Typed extensions | Field definitions and values extend tasks and projects. Templates capture reusable project structure. Intake forms use those definitions, and documents carry versioned context. |
| Time structures | Baselines, cycles, appetite, hill positions, capacity and scenarios add planning facts. A multi-project timeline combines authorized project plans on read. |
| Workflow | Named states sit within task statuses. Transition rules, automations and review of a person's work extend the existing execution path. |

## Decision

1. Use Rust sidecar tables keyed to the existing entities and give each
   feature a separate Rust path prefix under [plan 0004 rule N0](../plans/0004-function-map-gaps-in-rust.md#language-per-component).
   The Node-owned rows and wire contracts retain their current shape.
2. Keep the organization as the data and permission boundary. Team and
   cross-organization views apply the existing membership and resource checks.
3. Keep the four task statuses and their built-in checks as the fixed floor.
   Additional conditions may restrict a transition. Agent output always
   waits for an authorized person.
4. Ship each screen and its scoped Rust agent read together once plan 0004
   A1c lands, where the data is available to agents. Writes remain human actions.
5. Ship each screen as its own lazy route. Today has 197,853 of 204,800
   gzip bytes in [milestone 184](../milestones/184-v0.2.29.md) and receives
   no new initial JavaScript from these screens.

| # | Adopted | Alternative considered |
| --- | --- | --- |
| 1 | A team groups members and work and carries settings. Organization membership and resource authority determine visibility. | Letting a team restrict who sees work in the organization. |
| 2 | A collection has an initiative or portfolio kind. Both kinds can use the same nesting and project roll-up. | Separate initiative and portfolio objects and roll-up engines. |
| 3 | A task has one home project. The home project retains cost, finance and the lead's authority. Further project links are for placement. | Multiple equal project parents that share cost or confer authority. |
| 4 | Named workflow states are grouped under the four fixed statuses. | Replacing the fixed statuses with configurable ones. |
| 5 | An automation rechecks the enabling person's current authority for each run, stops at depth three and at the rate limit, and audits the rule. | Running with a service principal or independent authority granted to the rule. |
| 6 | Intake forms require sign-in. Signed-in members and guests submit, and authorized team members decide requests. | Public forms, which require a separate product decision. |
| 7 | Documents store versioned Markdown. | Real-time collaborative editing. |
| 8 | Capacity is personal data available to administrators and the person concerned, following the rate visibility model. | Publishing individual capacity to the team or to agents. |
| 9 | Agents can read authorized data that is open to agents. They propose changes through `suggestions.create` for a person to apply. | Allowing an agent to write these objects or decide reviews. |

## Consequences

Wave B can ship isolated sidecars while the existing work-item writers
continue to run. Wave D changes what happens when a task is created or
moves status. Today those operations are reachable through task routes,
review and trusted review, and the `tasks.update`, `inbox.request_review`
and `runs.submit` tools. A transition rule or automation implemented
through only one of those paths would apply inconsistently. Wave C moves
the relevant REST and MCP writes to Rust first so Wave D can apply one
authority check, one transaction, and the usual audit and change event
regardless of entry point. The cutover still uses the wire, permission and
audit parity checks in [plan 0001](../plans/0001-rust-backend-port.md).

The planned contracts live in the work structure, planning and time, and
workflow specs. Their delivery order and release conditions are recorded in
[plan 0005](../plans/0005-work-structure-planning-execution.md).
