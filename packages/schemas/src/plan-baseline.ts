import {
  array,
  boolean,
  enum as enumOf,
  type infer as Infer,
  int,
  iso,
  maxLength,
  minimum,
  nullable,
  refine,
  strictObject,
  string,
} from "zod/mini";
import { idSchema } from "./primitives";

// Saved baselines (plan 0005 T1, spec planning-time.md PT-1). The project's
// lead or an admin saves the Gantt's dates; readers compare them with the
// live plan.
const day = nullable(iso.date());
const days = nullable(int());
const count = int().check(minimum(0));
export const baselineItemKindSchema = enumOf(["task", "milestone"]);
export const baselineChangeSchema = enumOf([
  "unchanged",
  "moved",
  "scheduled",
  "unscheduled",
  "added",
  "removed",
]);
export const planBaselineSchema = strictObject({
  id: idSchema,
  workspaceId: idSchema,
  projectId: idSchema,
  name: string().check(
    refine((value) => value.trim().length > 0 && value.length <= 80),
  ),
  timeZone: string(),
  createdBy: nullable(idSchema),
  createdAt: iso.datetime(),
  itemCount: count,
});
export const projectBaselinesSchema = strictObject({
  baselines: array(planBaselineSchema).check(maxLength(100)),
  canSave: boolean(),
});
export const planBaselineInputSchema = strictObject({
  projectId: idSchema,
  name: string().check(
    refine(
      (value) =>
        !value.includes("\0") &&
        value.trim().length > 0 &&
        Array.from(value.trim()).length <= 80,
    ),
  ),
});
export const baselineVarianceSchema = strictObject({
  kind: baselineItemKindSchema,
  sourceId: idSchema,
  label: string(),
  baselineStart: day,
  baselineFinish: day,
  liveStart: day,
  liveFinish: day,
  startVarianceDays: days,
  finishVarianceDays: days,
  change: baselineChangeSchema,
});
export const baselineComparisonSchema = strictObject({
  baseline: planBaselineSchema,
  summary: strictObject({
    moved: count,
    added: count,
    removed: count,
    unscheduled: count,
    finishVarianceDays: days,
  }),
  items: array(baselineVarianceSchema).check(maxLength(10000)),
});
export const agentBaselinesSchema = strictObject({
  baselines: array(planBaselineSchema).check(maxLength(100)),
  latest: nullable(baselineComparisonSchema),
});
export type PlanBaseline = Infer<typeof planBaselineSchema>;
export type BaselineChange = Infer<typeof baselineChangeSchema>;
export type BaselineVariance = Infer<typeof baselineVarianceSchema>;
export type BaselineComparison = Infer<typeof baselineComparisonSchema>;
