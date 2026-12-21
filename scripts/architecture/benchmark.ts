// Taff's assessment against the project-management catalog of the func-map
// skill (.claude/skills/func-map/catalogs/project-management.ts). One mark per
// catalog function. Every `where` id is an object of the OMV model
// (architecture/omv.json), so a claim cannot outlive the code it points at.
import type { Assessment } from "../../.claude/skills/func-map/scripts/func-map.ts";

export const ASSESSMENT: Assessment = {
  subject: "Taff",
  evidence: "objects of Taff's own OMV model, checked against the code",
  marks: {
    "organization-boundary-data-permission": {
      status: "yes",
      where: ["concept:organization", "module:orgs"],
    },
    "teams-inside-organization-settings": {
      status: "partial",
      where: [
        "concept:team",
        "module:structure",
        "concept:workflow-state",
        "concept:workflow-rule",
      ],
      note: "Teams with a lead, members and projects keep their own named states; rules on a change of state per team follow. Planned: plan 0005, E3.",
    },
    "level-above-organization": {
      status: "no",
      where: ["concept:org_group"],
      note: "Search and the brief can read across organizations. Planned: plan 0005, W4.",
    },
    "goals-measure-target": {
      status: "yes",
      where: ["concept:goal", "module:structure", "tool:goals.list"],
      note: "The owner records values against a start and a target; members and agents read the history.",
    },
    "initiatives-efforts-advance-goals": {
      status: "yes",
      where: ["concept:collection", "module:structure", "concept:goal"],
      note: "Initiatives group projects in up to three levels with progress and risk roll-ups, and goals name the initiatives and projects they advance.",
    },
    "portfolios-projects-managed-reported": {
      status: "yes",
      where: ["concept:collection", "module:structure", "concept:brief"],
      note: "Portfolios roll up their projects' tasks, overdue work and latest health; the brief and the organization export show all projects.",
    },
    projects: { status: "yes", where: ["concept:project", "module:projects"] },
    "phases-sections-inside-project": {
      status: "yes",
      where: [
        "concept:project-phase",
        "module:projects",
        "tool:projects.phases.list",
      ],
      note: "Agents read saved phases with tasks:read.",
    },
    "milestones-checkpoints": {
      status: "yes",
      where: ["concept:milestone", "module:planning"],
    },
    "tasks-subtasks": {
      status: "yes",
      where: ["concept:task", "concept:subtask"],
      note: "No limit on subtask depth.",
    },
    "task-several-projects": {
      status: "no",
      where: ["concept:task-project"],
      note: "A task has at most one project. Planned: plan 0005, W5.",
    },
    labels: { status: "yes", where: ["concept:label"] },
    "custom-fields": {
      status: "yes",
      where: [
        "concept:field-definition",
        "concept:field-value",
        "module:structure",
        "tool:tasks.fields.list",
      ],
      note: "Admins define text, number, date, choice, person and yes/no fields for tasks or projects; task editors and project admins set them; agents read them.",
    },
    "views-regroup-work-template": {
      status: "yes",
      where: ["concept:sectors", "module:sectors"],
      note: "Six fixed sector labels.",
    },
    "project-templates-blueprints": {
      status: "no",
      where: ["concept:project-template"],
      note: "The operation template regroups tasks; it does not create a project. Planned: plan 0005, W7.",
    },
    "dependencies-between-tasks-milestones": {
      status: "yes",
      where: ["concept:dependency"],
    },
    "other-task-links-related": {
      status: "yes",
      where: [
        "concept:task_link",
        "route:GET /api/task-links",
        "tool:tasks.links.list",
      ],
      note: "Agent reads require tasks:read and task edit authority.",
    },
    "due-dates": { status: "yes", where: ["concept:due_date"] },
    "calendar-blocks-repeat": {
      status: "yes",
      where: ["concept:schedule_block", "module:calendar"],
    },
    "gantt-dependencies-critical-path": {
      status: "yes",
      where: ["concept:plan", "concept:gantt", "module:planning"],
    },
    "forecast-finish-lateness": {
      status: "yes",
      where: ["concept:gantt", "concept:completion"],
    },
    "saved-baseline-variance-against": {
      status: "yes",
      where: [
        "concept:plan-baseline",
        "module:planning",
        "tool:projects.baselines.list",
      ],
      note: "A project's lead or an admin saves the Gantt as a named baseline; readers and agents see each bar's saved and live dates, the variance in days and what was added, removed or unscheduled.",
    },
    "timeline-across-several-projects": {
      status: "yes",
      where: [
        "concept:multi-timeline",
        "module:planning",
        "tool:timelines.read",
      ],
      note: "One read-only Gantt over chosen projects, a team or a collection under Organizations → Timelines, from each readable project's live plan; agents read it through timelines.read.",
    },
    "cycles-sprints-iterations": {
      status: "yes",
      where: ["concept:cycle", "module:planning", "tool:cycles.list"],
      note: "An admin or a member of the team adds dated cycles and puts tasks they may edit in them; closing a cycle carries unfinished tasks to the next one and keeps its own as history. Agents read them through cycles.list.",
    },
    "appetite-fix-time-vary": {
      status: "yes",
      where: [
        "concept:appetite",
        "module:planning",
        "tool:projects.appetites.list",
      ],
      note: "The project's lead or an admin sets an appetite in days for the project or a phase and marks tasks must-have or nice-to-have; the timeline reads the forecast against it and flags nice-to-have scope for review while it runs over, without moving any date. Agents read it through projects.appetites.list.",
    },
    "hill-chart-figuring-it": {
      status: "yes",
      where: [
        "concept:hill-point",
        "module:planning",
        "tool:projects.hill.list",
      ],
      note: "Each phase and parent task of a project is a dot on a hill chart on its timeline; its editors record positions, every move is kept, and a dot whose two latest positions match is flagged as not moved. Agents read it through projects.hill.list.",
    },
    "workload-capacity-planning": {
      status: "yes",
      where: ["concept:member-capacity", "concept:workload", "module:planning"],
      note: "An admin records each person's available hours per week and reads everyone's weeks beside the task-days of their open planned tasks and the hours they logged; anyone else reads their own. Agents get no capacity read.",
    },
    "if-scenarios-before-committing": {
      status: "yes",
      where: ["concept:scenario"],
      note: "Project editors compare finish, critical path and authorized weekly task-days with the live plan without changing it. Scoped agents read comparisons without personal load.",
    },
    "board-list-today-view": {
      status: "yes",
      where: ["concept:board", "module:tasks"],
    },
    "fixed-set-task-states": {
      status: "yes",
      where: ["concept:task"],
      note: "To do, in progress, waiting for review, done.",
    },
    "configurable-states-team-project": {
      status: "partial",
      where: [
        "concept:workflow-state",
        "module:workflow",
        "tool:projects.states.list",
        "concept:state-board",
      ],
      note: "Admins and team leads name states inside the four statuses for a team or project; task editors set them in task detail; agents read a project's states. The board and filters do not show them yet. Planned: plan 0005, E2b.",
    },
    "rules-state-change-who": {
      status: "partial",
      where: [
        "function:task:status",
        "function:task:finish",
        "function:task:review",
        "concept:workflow-rule",
      ],
      note: "The rules exist in the permission function and are not configurable. Planned: plan 0005, E3.",
    },
    automations: {
      status: "no",
      where: ["concept:automation"],
      note: "Planned: plan 0005, E5.",
    },
    "request-forms-intake-queues": {
      status: "no",
      where: ["concept:intake-form", "concept:intake-request"],
      note: "Planned: plan 0005, E6.",
    },
    "quick-capture-plain-language": {
      status: "yes",
      where: ["module:tasks"],
      note: "Quick Add reads date, priority, project and label.",
    },
    "personal-inbox-needs-me": {
      status: "yes",
      where: ["concept:inbox_item", "module:inbox"],
    },
    "comments-mentions": { status: "yes", where: ["concept:comment"] },
    "search-across-organization": { status: "yes", where: ["module:tasks"] },
    "documents-beside-work": {
      status: "no",
      where: ["concept:document"],
      note: "Planned: plan 0005, E1.",
    },
    "map-ideas-evidence-sources": {
      status: "yes",
      where: ["concept:mind_node", "concept:source", "module:mind"],
    },
    "review-deliverable-approve-request": {
      status: "partial",
      where: ["concept:review", "concept:deliverable", "concept:task-review"],
      note: "For agent deliverables. Work by people has no review step. Planned: plan 0005, E4.",
    },
    "admin-member-guest": {
      status: "yes",
      where: ["concept:role", "module:orgs"],
    },
    "roles-towards-thing-owner": {
      status: "yes",
      where: ["role:owner", "role:worker", "role:person_in_charge"],
    },
    "table-who-may-do": { status: "yes", where: ["module:access"] },
    "audit-log": {
      status: "yes",
      where: ["concept:audit_record", "module:audit"],
    },
    "email-username-phone-sign": {
      status: "yes",
      where: ["concept:user", "module:identity"],
    },
    "single-sign-user-provisioning": { status: "no" },
    "agents-members-given-work": {
      status: "yes",
      where: ["concept:agent", "role:agent"],
    },
    "run-step-log-deliverables": {
      status: "yes",
      where: ["concept:run", "concept:run_event", "concept:deliverable"],
    },
    "agent-may-do-allow": { status: "yes", where: ["concept:capability"] },
    "request-waits-person-expiry": { status: "yes", where: ["concept:grant"] },
    "person-accepts-result-agent": {
      status: "yes",
      where: ["concept:review", "function:task:finish"],
    },
    "acceptance-criteria-stated-task": {
      status: "yes",
      where: [
        "concept:acceptance-criterion",
        "concept:review",
        "tool:tasks.criteria.list",
      ],
      note: "Agent reads require tasks:read and task edit authority.",
    },
    "cost-time-limit-agent": {
      status: "yes",
      where: ["concept:run", "concept:agent"],
    },
    "cost-result-including-failed": {
      status: "yes",
      where: [
        "route:GET /api/costs/tasks/{id}",
        "route:GET /api/costs/projects/{id}",
      ],
    },
    "agents-any-provider-through": {
      status: "yes",
      where: ["concept:token", "module:access"],
      note: "MCP with OAuth; the same permission function as a person.",
    },
    "log-agent-call": { status: "yes", where: ["concept:tool_call"] },
    "agent-memory-carries-across": {
      status: "partial",
      where: ["concept:agent_memory", "module:agents"],
      note: "People propose notes and the supervisor or an admin approves them; agents read approved notes (agents.memory.list). Notes an agent proposes itself need a write tool. Plan 0006, G1.",
    },
    "building-agents-triggers-without": {
      status: "no",
      where: ["concept:agent_definition", "concept:agent_trigger"],
      note: "Planned: plan 0006, G2, after plan 0005 E5.",
    },
    "daily-brief-questions-about": {
      status: "yes",
      where: ["concept:brief", "module:assistant"],
    },
    "suggestions-person-applies-undoes": {
      status: "yes",
      where: ["concept:suggestion"],
    },
    "person-s-health-update": {
      status: "yes",
      where: [
        "concept:project_health_update",
        "route:POST /api/project-updates",
        "tool:projects.updates.list",
      ],
      note: "Agents read the newest health updates with tasks:read.",
    },
    "risk-computed-plan": {
      status: "yes",
      where: ["concept:completion", "module:planning"],
    },
    "dashboards-across-projects": {
      status: "yes",
      where: ["concept:dashboard", "module:assistant"],
    },
    "personal-daily-digest": { status: "yes", where: ["concept:digest"] },
    "scheduled-summaries-stakeholders-share": {
      status: "yes",
      where: [
        "concept:summary",
        "concept:audience",
        "concept:share_link",
        "module:summaries",
      ],
    },
    "view-exported-image": {
      status: "yes",
      where: ["concept:exported_image", "module:export"],
    },
    "notification-choices-quiet-hours": {
      status: "yes",
      where: ["concept:notification_setting"],
    },
    "graph-people-work-companies": {
      status: "yes",
      where: ["concept:relations_graph", "module:relations"],
    },
    "client-companies-contacts": {
      status: "yes",
      where: ["concept:company", "concept:contact", "module:crm"],
    },
    "named-outside-roles-project": {
      status: "yes",
      where: ["concept:stakeholder"],
    },
    "commercial-stage-lead-closed": {
      status: "yes",
      where: ["concept:project"],
    },
    "contract-amount-payments-received": {
      status: "yes",
      where: ["concept:contract", "concept:payment"],
    },
    "budget-against-actual-cost": {
      status: "yes",
      where: [
        "concept:project-budget",
        "concept:time-entry",
        "module:projects",
      ],
    },
    "time-tracking": {
      status: "yes",
      where: ["concept:time-entry", "concept:member-rate"],
    },
    "staffing-utilization-forecast": {
      status: "no",
      where: ["concept:utilization"],
      note: "Planned: plan 0006, G3, after plan 0005 T6.",
    },
    "profit-margin-project": {
      status: "yes",
      where: ["concept:project-margin", "module:projects"],
    },
    invoicing: { status: "no" },
    "deciding-which-work-fund": {
      status: "no",
      where: ["concept:funding_proposal"],
      note: "Planned: plan 0006, G4, after plan 0005 W2 and W3.",
    },
    "rest-interface": { status: "yes", where: ["module:kernel"] },
    "tool-interface-agents": { status: "yes", where: ["module:access"] },
    "live-updates-open-screen": { status: "yes", where: ["module:audit"] },
    "installable-web-app-three": {
      status: "yes",
      note: "English, Simplified and Traditional Chinese.",
    },
    "native-phone-apps": { status: "no" },
    "ready-made-integrations": {
      status: "partial",
      note: "E-mail, SMS and a private WeChat approval bridge.",
    },
    "self-hosted-open-licence": { status: "yes", note: "MIT licence." },
  },
};
