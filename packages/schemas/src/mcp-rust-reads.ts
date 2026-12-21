import { array, iso, nullable, optional, strictObject } from "zod/mini";
import { agentMemoryListSchema } from "./agent-memory";
import { appetiteListSchema } from "./appetite";
import { collectionListSchema } from "./collection";
import {
  combinedTimelineArgsSchema,
  combinedTimelineSchema,
} from "./combined-timeline";
import { agentCycleListSchema, cyclesToolArgsSchema } from "./cycle";
import { targetFieldsSchema } from "./field";
import { goalListSchema } from "./goal";
import { projectHillSchema } from "./hill";
import { agentBaselinesSchema } from "./plan-baseline";
import { idSchema } from "./primitives";
import { projectHealthUpdateListSchema } from "./project-health";
import { projectPhaseListSchema } from "./project-phase";
import { scenarioSchema } from "./scenarios";
import { taskCriteriaListSchema } from "./task-criteria";
import { taskLinkListSchema } from "./task-link";
import { teamListSchema } from "./team";
import { workflowStateListSchema } from "./workflow-state";

const agentProjection = strictObject({
  finishDate: nullable(iso.date()),
  criticalPath: array(idSchema),
});
const taskArgs = strictObject({
  taskId: idSchema,
  workspaceId: optional(idSchema),
});
const projectArgs = strictObject({
  projectId: idSchema,
  workspaceId: optional(idSchema),
});

export const mcpRustReads = {
  "tasks.criteria.list": {
    title: "Read task acceptance criteria",
    description:
      "List a task's acceptance criteria in position order. Requires tasks:read and permission to edit the assigned task.",
    args: taskArgs,
    result: taskCriteriaListSchema,
  },
  "tasks.links.list": {
    title: "Read task links",
    description:
      "List related and duplicate links the agent can see. Requires tasks:read and permission to edit the assigned task.",
    args: taskArgs,
    result: taskLinkListSchema,
  },
  "tasks.fields.list": {
    title: "Read a task's custom fields",
    description:
      "List the custom fields defined for tasks in the agent's organization (active ones, and archived ones that still hold a value on this task) with the task's values. Requires tasks:read and permission to edit the assigned task.",
    args: taskArgs,
    result: targetFieldsSchema,
  },
  "projects.fields.list": {
    title: "Read a project's custom fields",
    description:
      "List the custom fields defined for projects in the agent's organization (active ones, and archived ones that still hold a value on this project) with the project's values. Requires tasks:read.",
    args: projectArgs,
    result: targetFieldsSchema,
  },
  "projects.scenarios.list": {
    title: "Compare project scenarios",
    description:
      "Read saved proposals and compare finish dates and critical paths with the live plan. Excludes personal workload. Requires tasks:read.",
    args: projectArgs,
    result: strictObject({
      scenarios: array(
        strictObject({
          ...scenarioSchema.shape,
          comparison: nullable(
            strictObject({ live: agentProjection, proposed: agentProjection }),
          ),
        }),
      ),
    }),
  },
  "projects.baselines.list": {
    title: "Read a project's saved baselines",
    description:
      "List a project's saved baselines, newest first, and compare the newest with the live plan: each task and milestone with its saved and live dates, the start and finish variance in days, and whether it moved, was added, removed, scheduled or is unscheduled. Read-only; requires tasks:read.",
    args: projectArgs,
    result: agentBaselinesSchema,
  },
  "projects.hill.list": {
    title: "Read a project's hill chart",
    description:
      "List a project's hill: its phases in order, then its parent tasks (tasks with a live subtask), each with its latest position (0 to 50 still figuring it out, 50 to 100 getting it done), whether its two latest positions are the same (stale), how many points it has and its latest 20 points. Read-only; requires tasks:read.",
    args: projectArgs,
    result: projectHillSchema,
  },
  "projects.appetites.list": {
    title: "Read a project's appetites",
    description:
      "List a project's appetites (its own first, then by phase): the budget in days, the forecast against it, how many days it runs over, and each task marked must-have or nice-to-have with its forecast finish. Nice-to-have tasks that are not done are flagged for review while the forecast runs over. Read-only; requires tasks:read.",
    args: projectArgs,
    result: appetiteListSchema,
  },
  "projects.states.list": {
    title: "Read a project's named states",
    description:
      "List the active named states that apply to a project: its own and its team's, each with its status (todo, in_progress, needs_review or done) and order. Read-only; requires tasks:read.",
    args: projectArgs,
    result: workflowStateListSchema,
  },
  "projects.phases.list": {
    title: "Read project phases",
    description:
      "List a project's phase date spans in saved order. Requires tasks:read.",
    args: projectArgs,
    result: projectPhaseListSchema,
  },
  "projects.updates.list": {
    title: "Read project health updates",
    description:
      "Read the newest page of a project's health updates. Requires tasks:read.",
    args: projectArgs,
    result: projectHealthUpdateListSchema,
  },
  "agents.memory.list": {
    title: "Read my approved memory notes",
    description:
      "List the notes a person approved for the calling agent, newest first. Proposals are never returned. Requires tasks:read.",
    args: strictObject({ workspaceId: optional(idSchema) }),
    result: agentMemoryListSchema,
  },
  "collections.list": {
    title: "Read the organization's collections",
    description:
      "List the active collections (initiatives and portfolios) of the agent's organization with kind, parent, lead, linked projects that are not archived and a roll-up over the collection and its active descendants: projects, tasks, done, overdue and project health. A collection grants no access. Requires tasks:read.",
    args: strictObject({ workspaceId: optional(idSchema) }),
    result: collectionListSchema,
  },
  "goals.list": {
    title: "Read the organization's goals",
    description:
      "List the active goals of the agent's organization with owner, unit, starting value, target, current value (the latest measurement, or the starting value), when it was measured and the collections and projects each advances that are not archived. A goal grants no access. Requires tasks:read.",
    args: strictObject({ workspaceId: optional(idSchema) }),
    result: goalListSchema,
  },
  "teams.list": {
    title: "Read the organization's teams",
    description:
      "List the active teams of the agent's organization with their lead, member ids and projects that are not archived. A team grants no access. Requires tasks:read.",
    args: strictObject({ workspaceId: optional(idSchema) }),
    result: teamListSchema,
  },
  "cycles.list": {
    title: "Read a team's cycles",
    description:
      "List a team's cycles, newest first, with dates, whether each is closed and where its unfinished tasks were carried, and the tasks in each that are not archived. Closed cycles keep their tasks as history. Read-only; requires tasks:read.",
    args: cyclesToolArgsSchema,
    result: agentCycleListSchema,
  },
  "timelines.read": {
    title: "Read one timeline over several projects",
    description:
      "Read one Gantt over up to 50 projects of the agent's organization: pass exactly one of projectIds, teamId or collectionId (a collection includes its active collections inside it). Each project shows its live bars, milestones, phases, dependencies inside the project and risk, as on its own timeline, without finance. Archived and other organizations' projects are left out. Read-only; requires tasks:read.",
    args: combinedTimelineArgsSchema,
    result: combinedTimelineSchema,
  },
} as const;

export const mcpRustReadNames = Object.keys(mcpRustReads) as Array<
  keyof typeof mcpRustReads
>;
