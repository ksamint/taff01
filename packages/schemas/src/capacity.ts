import {
  array,
  boolean,
  type infer as Infer,
  int,
  iso,
  maximum,
  minimum,
  nullable,
  number,
  optional,
  refine,
  strictObject,
  string,
} from "zod/mini";
import { idSchema } from "./primitives";

// Weekly capacity and workload (plan 0005 T6, spec planning-time.md PT-6).
// Units stay apart: available and logged time are hours, planned work is
// the calendar days of a person's open planned tasks in the week.
const hours = number().check(
  minimum(0),
  maximum(168),
  refine((value) => Math.round(value * 100) / 100 === value),
);
const count = int().check(minimum(0));
export const capacityWeekSchema = strictObject({
  weekStart: iso.date(),
  availableHours: nullable(hours),
  version: nullable(int().check(minimum(1))),
  plannedDays: count,
  plannedTasks: count,
  loggedHours: number().check(minimum(0)),
});
export const personCapacitySchema = strictObject({
  memberId: idSchema,
  name: string(),
  canEdit: boolean(),
  weeks: array(capacityWeekSchema),
});
export const capacityViewSchema = strictObject({
  workspaceId: idSchema,
  timeZone: string(),
  today: iso.date(),
  weeks: array(iso.date()),
  people: array(personCapacitySchema),
  canManage: boolean(),
});
export const capacityInputSchema = strictObject({
  availableHours: hours,
  version: optional(int().check(minimum(1))),
});
export const memberCapacitySchema = strictObject({
  memberId: idSchema,
  weekStart: iso.date(),
  availableHours: hours,
  version: int().check(minimum(1)),
});

export type CapacityWeek = Infer<typeof capacityWeekSchema>;
export type PersonCapacity = Infer<typeof personCapacitySchema>;
export type CapacityView = Infer<typeof capacityViewSchema>;
export type CapacityInput = Infer<typeof capacityInputSchema>;
export type MemberCapacity = Infer<typeof memberCapacitySchema>;
