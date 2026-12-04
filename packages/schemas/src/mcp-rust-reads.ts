import { optional, strictObject } from "zod/mini";
import { agentMemoryListSchema } from "./agent-memory";
import { idSchema } from "./primitives";
import { projectHealthUpdateListSchema } from "./project-health";
import { projectPhaseListSchema } from "./project-phase";
import { taskCriteriaListSchema } from "./task-criteria";
import { taskLinkListSchema } from "./task-link";
import { teamListSchema } from "./team";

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
  "teams.list": {
    title: "Read the organization's teams",
    description:
      "List the active teams of the agent's organization with their lead, member ids and projects that are not archived. A team grants no access. Requires tasks:read.",
    args: strictObject({ workspaceId: optional(idSchema) }),
    result: teamListSchema,
  },
} as const;

export const mcpRustReadNames = Object.keys(mcpRustReads) as Array<
  keyof typeof mcpRustReads
>;
