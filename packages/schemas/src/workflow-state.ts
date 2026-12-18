import {
  array,
  boolean,
  enum as enumOf,
  type infer as Infer,
  int,
  iso,
  maximum,
  maxLength,
  minimum,
  nullable,
  optional,
  refine,
  strictObject,
  string,
} from "zod/mini";
import { idSchema } from "./primitives";

// Named states (plan 0005 E2, spec workflow.md WF-2). Admins and team leads
// keep ordered labels inside the four fixed statuses for a team or a
// project; the people who may edit a task give it one of its current status.
const name = string().check(
  refine(
    (value) =>
      !value.includes("\0") &&
      value.trim().length > 0 &&
      Array.from(value.trim()).length <= 40,
  ),
);
const version = int().check(minimum(1));
export const stateCategorySchema = enumOf([
  "todo",
  "in_progress",
  "needs_review",
  "done",
]);
export const workflowStateSchema = strictObject({
  id: idSchema,
  workspaceId: idSchema,
  teamId: nullable(idSchema),
  projectId: nullable(idSchema),
  category: stateCategorySchema,
  name,
  position: int().check(minimum(0)),
  version,
  archivedAt: nullable(iso.datetime()),
  updatedAt: iso.datetime(),
});
export const workflowStateListSchema = array(workflowStateSchema).check(
  maxLength(200),
);
export const scopeStatesSchema = strictObject({
  states: workflowStateListSchema,
  inherited: workflowStateListSchema,
  canManage: boolean(),
});
export const workflowStateInputSchema = strictObject({
  teamId: optional(nullable(idSchema)),
  projectId: optional(nullable(idSchema)),
  category: stateCategorySchema,
  name,
});
export const workflowStateEditSchema = strictObject({
  version,
  name,
  position: int().check(minimum(0), maximum(199)),
  archived: boolean(),
});
export const taskStateSchema = strictObject({
  taskId: idSchema,
  category: stateCategorySchema,
  stateId: nullable(idSchema),
  states: workflowStateListSchema,
  canSet: boolean(),
});
export const taskStateInputSchema = strictObject({ stateId: idSchema });
export type StateCategory = Infer<typeof stateCategorySchema>;
export type WorkflowState = Infer<typeof workflowStateSchema>;
export type ScopeStates = Infer<typeof scopeStatesSchema>;
export type TaskState = Infer<typeof taskStateSchema>;
