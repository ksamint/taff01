import {
  array,
  boolean,
  type infer as Infer,
  int,
  iso,
  maxLength,
  minimum,
  nullable,
  optional,
  refine,
  strictObject,
  string,
} from "zod/mini";
import { idSchema } from "./primitives";

// Cycles (plan 0005 T3, spec planning-time.md PT-3): a team's time boxes. An
// admin or a member of the team plans them; closing one copies its
// unfinished tasks to the next cycle and keeps its own as history.
const name = string().check(
  refine(
    (value) =>
      !value.includes("\0") &&
      value.trim().length > 0 &&
      Array.from(value).length <= 80,
  ),
);
const count = int().check(minimum(0));
export const cycleSchema = strictObject({
  id: idSchema,
  workspaceId: idSchema,
  teamId: idSchema,
  name,
  startDate: iso.date(),
  endDate: iso.date(),
  closedAt: nullable(iso.datetime()),
  carriedToId: nullable(idSchema),
  version: int().check(minimum(1)),
  taskCount: count,
  doneCount: count,
});
export const teamCyclesSchema = strictObject({
  teamId: idSchema,
  cycles: array(cycleSchema),
  canManage: boolean(),
});
export const cycleTaskSchema = strictObject({
  id: idSchema,
  number: int(),
  title: string(),
  status: string(),
  projectId: nullable(idSchema),
  projectName: nullable(string()),
  ownerId: idSchema,
  canEdit: boolean(),
});
export const cycleDetailSchema = strictObject({
  cycle: cycleSchema,
  tasks: array(cycleTaskSchema),
  candidates: array(
    strictObject({
      id: idSchema,
      number: int(),
      title: string(),
      projectName: nullable(string()),
    }),
  ).check(maxLength(200)),
  canManage: boolean(),
});
export const cycleInputSchema = strictObject({
  teamId: idSchema,
  name,
  startDate: iso.date(),
  endDate: iso.date(),
});
export const agentCycleListSchema = array(
  strictObject({ cycle: cycleSchema, tasks: array(cycleTaskSchema) }),
);
export const cyclesToolArgsSchema = strictObject({
  teamId: idSchema,
  workspaceId: optional(idSchema),
});
export type Cycle = Infer<typeof cycleSchema>;
export type TeamCycles = Infer<typeof teamCyclesSchema>;
export type CycleDetail = Infer<typeof cycleDetailSchema>;
