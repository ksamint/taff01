import { optional, strictObject } from "zod/mini";
import { idSchema } from "./primitives";
import { projectHealthUpdateListSchema } from "./project-health";
import { projectPhaseListSchema } from "./project-phase";
import { taskCriteriaListSchema } from "./task-criteria";
import { taskLinkListSchema } from "./task-link";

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
} as const;

export const mcpRustReadNames = Object.keys(mcpRustReads) as Array<
  keyof typeof mcpRustReads
>;
