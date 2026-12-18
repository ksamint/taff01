import {
  array,
  boolean,
  type infer as Infer,
  int,
  iso,
  maxLength,
  minimum,
  nullable,
  number,
  optional,
  refine,
  strictObject,
  string,
} from "zod/mini";
import { idSchema } from "./primitives";

// Goals (plan 0005 W3, spec work-structure.md WS-5). A goal measures one
// number from a starting value toward a target; its current value is the
// latest update. It hides nothing and grants nothing.
const text = (max: number, empty: boolean) =>
  string().check(
    refine(
      (value) =>
        !value.includes("\0") &&
        (empty || value.trim().length > 0) &&
        Array.from(value.trim()).length <= max,
    ),
  );
const name = text(120, false);
const unit = text(24, true);
const note = text(280, true);
const amount = number().check(
  refine((value) => Number.isFinite(value) && Math.abs(value) <= 1e12),
);
const version = int().check(minimum(1));
export const goalLinkSchema = strictObject({
  id: idSchema,
  collectionId: nullable(idSchema),
  projectId: nullable(idSchema),
  name: string(),
});
export const goalSchema = strictObject({
  id: idSchema,
  workspaceId: idSchema,
  ownerMemberId: nullable(idSchema),
  name,
  unit,
  startValue: amount,
  targetValue: amount,
  currentValue: amount,
  measuredAt: nullable(iso.datetime()),
  version,
  archivedAt: nullable(iso.datetime()),
  links: array(goalLinkSchema).check(maxLength(50)),
  updatedAt: iso.datetime(),
});
export const goalListSchema = array(goalSchema);
export const goalInputSchema = strictObject({
  workspaceId: idSchema,
  name,
  unit: optional(unit),
  startValue: amount,
  targetValue: amount,
});
export const goalEditSchema = strictObject({
  version,
  name,
  unit,
  startValue: amount,
  targetValue: amount,
  ownerMemberId: nullable(idSchema),
  archived: boolean(),
});
export const goalLinkInputSchema = strictObject({
  collectionId: optional(nullable(idSchema)),
  projectId: optional(nullable(idSchema)),
});
export const goalUpdateSchema = strictObject({
  id: idSchema,
  goalId: idSchema,
  memberId: nullable(idSchema),
  value: amount,
  note,
  createdAt: iso.datetime(),
});
export const goalUpdateListSchema = array(goalUpdateSchema);
export const goalUpdateInputSchema = strictObject({
  value: amount,
  note: optional(note),
});
export type Goal = Infer<typeof goalSchema>;
export type GoalEdit = Infer<typeof goalEditSchema>;
export type GoalUpdate = Infer<typeof goalUpdateSchema>;

/** Progress from the start toward the target, 0 to 1 (beyond the target is 1). */
export function goalProgress(
  goal: Pick<Goal, "startValue" | "targetValue" | "currentValue">,
) {
  const ratio =
    (goal.currentValue - goal.startValue) /
    (goal.targetValue - goal.startValue);
  return Math.min(1, Math.max(0, Number.isFinite(ratio) ? ratio : 0));
}
