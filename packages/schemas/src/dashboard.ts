import {
  array,
  boolean,
  enum as enumOf,
  type infer as Infer,
  int,
  iso,
  maxLength,
  minLength,
  nullable,
  record,
  refine,
  strictObject,
  string,
} from "zod/mini";
import { idSchema } from "./primitives";
import { projectActualSchema } from "./project-actual";

// Dashboards across projects (plan 0006 G5).
export const dashboardWidgetSchema = enumOf([
  "status",
  "risk",
  "budget",
  "milestones",
]);
const name = string().check(
  refine(
    (value) =>
      !value.includes("\0") &&
      value.trim().length > 0 &&
      Array.from(value.trim()).length <= 80,
  ),
);
const widgets = array(dashboardWidgetSchema).check(minLength(1), maxLength(4));
const projectIds = array(idSchema).check(maxLength(50));
export const dashboardSchema = strictObject({
  id: idSchema,
  workspaceId: idSchema,
  ownerId: idSchema,
  name,
  shared: boolean(),
  widgets,
  projectIds,
  updatedAt: iso.datetime(),
});
export const dashboardListSchema = array(dashboardSchema);
export const dashboardInputSchema = strictObject({
  workspaceId: idSchema,
  name,
  shared: boolean(),
  widgets,
  projectIds,
});
export const dashboardEditSchema = strictObject({
  name,
  shared: boolean(),
  widgets,
  projectIds,
});
export const dashboardDataSchema = strictObject({
  dashboardId: idSchema,
  hidden: int(),
  projects: array(
    strictObject({
      projectId: idSchema,
      name: string(),
      tasks: nullable(record(string(), int())),
      risk: nullable(
        strictObject({ level: string(), forecastEnd: nullable(iso.date()) }),
      ),
      finance: nullable(projectActualSchema),
      nextMilestone: nullable(
        strictObject({ name: string(), date: iso.date() }),
      ),
    }),
  ),
});
export type Dashboard = Infer<typeof dashboardSchema>;
export type DashboardWidget = Infer<typeof dashboardWidgetSchema>;
export type DashboardData = Infer<typeof dashboardDataSchema>;
