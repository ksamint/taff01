import {
  array,
  boolean,
  enum as enumOf,
  type infer as Infer,
  int,
  iso,
  maximum,
  minimum,
  nullable,
  strictObject,
  string,
} from "zod/mini";
import { idSchema } from "./primitives";

// Appetite and scope (plan 0005 T4, spec planning-time.md PT-4): a time budget
// in days for a project or one of its phases, read against the live forecast.
// Nice-to-have tasks are flagged for review while the forecast runs over; the
// plan's dates never change.
export const scopeImportanceSchema = enumOf(["must", "nice"]);
const appetiteDays = int().check(minimum(1), maximum(1000));
export const scopedTaskSchema = strictObject({
  taskId: idSchema,
  number: int(),
  title: string(),
  status: string(),
  importance: scopeImportanceSchema,
  version: int().check(minimum(1)),
  forecastEnd: nullable(iso.date()),
  review: boolean(),
});
export const appetiteSchema = strictObject({
  id: idSchema,
  workspaceId: idSchema,
  projectId: idSchema,
  phaseId: nullable(idSchema),
  phaseName: nullable(string()),
  days: appetiteDays,
  version: int().check(minimum(1)),
  start: nullable(iso.date()),
  forecastEnd: nullable(iso.date()),
  mustForecastEnd: nullable(iso.date()),
  forecastDays: nullable(int()),
  overDays: int().check(minimum(0)),
  tasks: array(scopedTaskSchema),
});
export const projectAppetitesSchema = strictObject({
  appetites: array(appetiteSchema),
  canManage: boolean(),
});
export const appetiteListSchema = array(appetiteSchema);
export const appetiteInputSchema = strictObject({
  projectId: idSchema,
  phaseId: nullable(idSchema),
  days: appetiteDays,
});

export type ScopeImportance = Infer<typeof scopeImportanceSchema>;
export type ScopedTask = Infer<typeof scopedTaskSchema>;
export type Appetite = Infer<typeof appetiteSchema>;
export type ProjectAppetites = Infer<typeof projectAppetitesSchema>;
