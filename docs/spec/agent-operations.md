# Agent operations

An organization administrator can model staffing and budget policies and
rehearse failure handling before granting any service access to live work.

## Roles and scope

Only a current human workspace administrator may read, change or simulate
an organization draft. Registry edits also require system administrator authority.
Agents, members, guests and former administrators cannot use the administrator routes.
A human task owner with a current member or administrator role can preview
executor choices for their own Agent task.

## Requirements

### Versioned drafts (AO-1)

- AO-1.1 GET and PUT /api/agent-operations use the current workspace.
  Save a complete draft and check both the policy and registry revisions.
  Stale changes return 409. Invalid references and cycles return 400.
  Audit every revision without including its body in the change event.
- AO-1.2 Register only central model metadata. Require a new ID when
  replacing a model. Organization administrators separately select allowed
  data categories. Disabled models cannot qualify for managed execution.
- AO-1.3 Definitions must reference local Agent members, registered
  executors and known MCP tools. Handoffs must form an acyclic graph
  with at most three edges along any path. No draft starts real work.
- AO-1.4 Keep the expected deliverable, instructions, exact state or label
  condition and executor order in the same immutable revision. An explicit
  manual start can be previewed regardless of the automatic event setting.
  A different assignment, label or state trigger yields no eligible result.
- AO-1.5 GET `/api/agent-operations/revisions` returns up to 20 earlier
  versions of one local Agent's instructions and deliverable before the
  given revision. Copying text into a draft requires a separate save and
  cannot restore previous grants, triggers, models or executor selection.

### Eligibility and rehearsal (AO-2)

- AO-2.1 POST /api/agent-operations/preview evaluates the saved version.
  Start on hold with zero budget. Intersect executor preferences with
  explicit limits. Any owner restriction requires Restricted protection.
  A managed destination needs an enabled approved model for the category.
- AO-2.2 A synthetic rehearsal models dispatch, loss of contact, budgets,
  recovery, review and a preapproved handoff. Its artifacts, costs and
  decisions have no effect on live tasks, Agent memory or provider accounts.
- AO-2.3 POST `/api/agent-operations/rehearsals` accepts only an enumerated
  command, workspace, rehearsal ID and expected version. Enforce creator
  and workspace on every transition. A stale command returns 409. A loss
  of contact with an outstanding charge blocks recovery until reconciled.
  Retire old attempts before retry. A successor needs the approved source
  artifact and inherits its restrictions. A memory needs separate approval.
- AO-2.4 GET `/api/agent-operations/rehearsals` returns the calling
  administrator's last rehearsal in this workspace, or null. Refreshing
  the screen shall preserve pending reconciliation, costs and approvals.

### Task owner drafts (AO-3)

- AO-3.1 GET and PUT `/api/tasks/{id}/execution-policy` shall require the
  current human owner of an active task assigned to a local Agent. A
  workspace administrator who does not own the task has no override.
- AO-3.2 The preview shall list only executors eligible for task data under
  the current policy and registry, in the administrator's order. Saving
  requires a nonempty subset with no duplicates. The preview shall show
  Restricted whenever the owner narrows the list or the policy requires it.
- AO-3.3 The server shall reject stale draft, task, policy and registry
  versions or a mismatched workspace or Agent with 409. A changed assignment,
  task, policy or registry invalidates the saved selection, even when the same
  executor ID returns. A stale preview shall start with no executor selected.
- AO-3.4 Each save shall create one audited revision. Saving does not alter
  existing task access or dispatch work. Tasks with drafts are excluded
  from automatic memory proposals.

## Boundaries

The console stores drafts and exercises synthetic jobs. It confers no
runtime grant or enforcement on existing external services. Live start,
automatic publication, provider traffic and automated task changes are
outside this delivery until the authoritative Rust writer, worker and
automation rules in Plan 0005 and end-to-end data restrictions are present.

## Acceptance

| Requirement | Evidence |
| --- | --- |
| AO-1 | backend/crates/taff-api/tests/agent_operations.rs |
| AO-2 | backend/crates/taff-worker, e2e/agent-operations.spec.ts |
| AO-3 | [Draft authority and audit](../../backend/crates/taff-db/src/task_execution_policy/tests.rs), [task owner preview](../../e2e/task-execution-policy.spec.ts), [routing](../../scripts/rust-routes.test.ts) |

## Sources

- [Agent access](agent-access.md)
- [Workflow](workflow.md)
- [Plan 0006](../plans/0006-function-map-remaining-gaps.md)
