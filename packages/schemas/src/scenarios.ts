import {
  array,
  boolean,
  type infer as Infer,
  iso,
  literal,
  nullable,
  optional,
  strictObject,
  string,
  union,
} from "zod/mini";
import { civilDateSchema, durationDaysSchema } from "./plan";
import { idSchema, nonnegativeInteger, versionSchema } from "./primitives";

const dependency = { from: idSchema, to: idSchema };
export const scenarioChangeSchema = union([
  strictObject({
    kind: literal("task"),
    taskId: idSchema,
    startDate: civilDateSchema,
    durationDays: durationDaysSchema,
  }),
  strictObject({
    kind: literal("dependency"),
    ...dependency,
    remove: boolean(),
  }),
]);
export const scenarioSchema = strictObject({
  id: idSchema,
  projectId: idSchema,
  name: string(),
  version: versionSchema,
  changes: array(scenarioChangeSchema),
});
export const projectScenariosSchema = strictObject({
  scenarios: array(scenarioSchema),
  tasks: array(
    strictObject({
      id: idSchema,
      title: string(),
      memberId: optional(idSchema),
      startDate: nullable(civilDateSchema),
      durationDays: nullable(durationDaysSchema),
      version: nullable(versionSchema),
    }),
  ),
  links: array(
    strictObject({ id: idSchema, ...dependency, version: versionSchema }),
  ),
  members: array(strictObject({ id: idSchema, name: string() })),
});
const projection = strictObject({
  finishDate: nullable(iso.date()),
  criticalPath: array(idSchema),
  weeklyLoad: optional(
    array(
      strictObject({
        memberId: idSchema,
        weekStart: iso.date(),
        plannedDays: nonnegativeInteger,
      }),
    ),
  ),
});
export const scenarioComparisonSchema = strictObject({
  live: projection,
  proposed: projection,
});
export type ScenarioChange = Infer<typeof scenarioChangeSchema>;
export type Scenario = Infer<typeof scenarioSchema>;
export type ProjectScenarios = Infer<typeof projectScenariosSchema>;
export type ScenarioComparison = Infer<typeof scenarioComparisonSchema>;
