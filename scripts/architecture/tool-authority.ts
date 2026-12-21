// Documentation of conditional checks. The live permission evaluators decide.
import type catalog from "../../packages/schemas/generated/mcp-tools.json";

type McpToolName = keyof typeof catalog;

import type { Action } from "../../packages/core/src/permissions";

type Authority = {
  tools: McpToolName[];
  actions: Action[];
  scopes: string[];
  resource: string;
  condition: string;
  projection: string;
};
const read = (
  tools: McpToolName[],
  resource: string,
  projection: string,
): Authority => ({
  tools,
  resource,
  projection,
  actions: ["workspace:read"],
  scopes: ["tasks:read"],
  condition: "Current workspace binding and tasks.read capability",
});
const write = (
  tools: McpToolName[],
  actions: Action[],
  resource: string,
  condition: string,
  scopes = ["tasks:write"],
): Authority => ({
  tools,
  actions,
  resource,
  condition,
  scopes,
  projection: "Authorized operation result in the bound workspace",
});
export const authorities: Authority[] = [
  read(
    ["workspaces.list"],
    "token",
    "Currently authorized workspace bindings only",
  ),
  read(
    ["agents.memory.list"],
    "Agent",
    "Calling Agent's approved, active notes only",
  ),
  read(
    ["context.get", "brief.get", "search.query", "quickadd.parse"],
    "workspace",
    "Caller-visible context or editable draft",
  ),
  read(
    [
      "tasks.list",
      "tasks.comments.list",
      "tasks.fields.list",
      "tasks.links.list",
      "tasks.criteria.list",
      "runs.get",
    ],
    "task",
    "Bound task, run or related records",
  ),
  read(
    ["calendar.list", "timeline.get", "timelines.read", "relations.get"],
    "plan",
    "Visible tasks and their scheduling or relation data",
  ),
  read(
    ["cycles.list", "teams.list", "collections.list", "goals.list"],
    "workspace",
    "Workspace-scoped records",
  ),
  read(
    [
      "projects.list",
      "projects.appetites.list",
      "projects.baselines.list",
      "projects.fields.list",
      "projects.hill.list",
      "projects.phases.list",
      "projects.states.list",
      "projects.updates.list",
    ],
    "project",
    "Bound projects and visible work",
  ),
  {
    ...read(
      ["projects.scenarios.list"],
      "active project",
      "Read-only comparison of visible tasks, no personal load",
    ),
    actions: ["workspace:read", "scenario:read"],
  },
  {
    ...read(
      ["companies.list", "contacts.get", "contacts.list"],
      "CRM",
      "Contact details require separate authorization",
    ),
    actions: ["contact:read", "contact:details"],
    condition: "crm.read, plus crm.contact_details for private fields",
  },
  {
    ...read(
      ["summaries.get", "summaries.list", "summaries.image"],
      "summary",
      "Permitted summary content or image",
    ),
    actions: ["summary:read"],
    scopes: ["summaries:read"],
    condition: "Current summary access",
  },
  {
    ...read(
      ["views.image"],
      "view",
      "Watermarked PNG with caller-visible data",
    ),
    actions: ["view:export"],
    scopes: ["tasks:read", "summaries:read"],
  },
  write(
    ["projects.create", "projects.edit"],
    ["project:manage"],
    "project",
    "Approved operation and projects.manage capability",
  ),
  write(
    ["tasks.create"],
    ["task:create"],
    "workspace",
    "tasks.write capability and valid owner",
  ),
  write(["tasks.edit"], ["task:edit"], "task", "Current worker and version"),
  write(
    ["tasks.update"],
    ["task:assign", "task:status"],
    "task",
    "Worker assignment or allowed status only. Review also needs inbox:review",
  ),
  write(["tasks.comments.add"], ["task:comment"], "task", "Current worker"),
  write(
    ["tasks.plan"],
    ["task:edit", "task:schedule"],
    "task",
    "Field-dependent edit and schedule checks",
    ["tasks:write for edits", "calendar:write for scheduling"],
  ),
  write(
    ["calendar.set", "calendar.schedule"],
    ["task:schedule"],
    "task",
    "calendar.schedule capability",
    ["calendar:write"],
  ),
  write(
    ["dependencies.add", "dependencies.remove"],
    ["dependency:edit"],
    "dependency",
    "Worker of successor task",
  ),
  write(
    ["files.attach"],
    ["files:attach"],
    "run",
    "Assigned worker with files.attach",
    ["files:write"],
  ),
  write(
    ["suggestions.create"],
    ["suggestion:create"],
    "task",
    "Assigned worker proposes only",
  ),
  write(
    ["grants.request"],
    ["grant:request"],
    "Agent",
    "Own request only. Requires a human decision",
    ["scope of requested capability"],
  ),
  write(["runs.start"], ["run:start"], "task", "Assigned worker", [
    "tasks:write",
    "inbox:review",
  ]),
  write(
    ["runs.control"],
    ["run:control"],
    "run",
    "Assigned worker and valid transition",
  ),
  write(
    ["runs.event"],
    ["run:submit"],
    "run",
    "Assigned worker and permitted event capability",
  ),
  {
    ...write(
      ["runs.submit", "inbox.request_review"],
      ["run:submit", "run:request_review"],
      "run",
      "Assigned worker with attached evidence",
      ["tasks:write", "inbox:review"],
    ),
    projection: "Pending human review only",
  },
];
export function authorityFor(name: string) {
  const matches = authorities.filter((row) =>
    row.tools.some((tool) => tool === name),
  );
  if (matches.length !== 1)
    throw new Error(`Expected one authority mapping for ${name}`);
  return matches[0]!;
}
