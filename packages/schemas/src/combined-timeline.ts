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
  minLength,
  nullable,
  optional,
  strictObject,
  string,
} from "zod/mini";
import { baselineItemKindSchema } from "./plan-baseline";
import { idSchema } from "./primitives";

// One timeline over several projects (plan 0005 T2, spec planning-time.md
// PT-2): a read-only Gantt for chosen projects, a team or a collection, from
// each project's live plan.
const count = int().check(minimum(0));
export const timelineScopeKindSchema = enumOf([
  "projects",
  "team",
  "collection",
]);
export const combinedTimelineItemSchema = strictObject({
  kind: baselineItemKindSchema,
  id: idSchema,
  title: string(),
  parentId: nullable(idSchema),
  depth: count,
  start: iso.date(),
  end: iso.date(),
  planned: boolean(),
  progress: int().check(minimum(0), maximum(100)),
  status: nullable(string()),
  critical: boolean(),
  behindDays: count,
});
const endSchema = strictObject({ kind: baselineItemKindSchema, id: idSchema });
export const combinedTimelineProjectSchema = strictObject({
  id: idSchema,
  name: string(),
  risk: string(),
  start: nullable(iso.date()),
  plannedEnd: nullable(iso.date()),
  forecastEnd: nullable(iso.date()),
  slipDays: int(),
  items: array(combinedTimelineItemSchema),
  dependencies: array(
    strictObject({
      id: idSchema,
      from: endSchema,
      to: endSchema,
      conflict: boolean(),
    }),
  ),
  phases: array(
    strictObject({
      id: idSchema,
      name: string(),
      start: iso.date(),
      end: iso.date(),
    }),
  ),
});
export const combinedTimelineSchema = strictObject({
  workspaceId: idSchema,
  today: iso.date(),
  timeZone: string(),
  scope: strictObject({
    kind: timelineScopeKindSchema,
    id: nullable(idSchema),
    name: nullable(string()),
  }),
  start: nullable(iso.date()),
  end: nullable(iso.date()),
  projects: array(combinedTimelineProjectSchema).check(maxLength(50)),
  truncated: boolean(),
});
// The agent tool's arguments: exactly one of the three, checked by the server.
export const combinedTimelineArgsSchema = strictObject({
  projectIds: optional(array(idSchema).check(minLength(1), maxLength(50))),
  teamId: optional(idSchema),
  collectionId: optional(idSchema),
  workspaceId: optional(idSchema),
});
export type CombinedTimeline = Infer<typeof combinedTimelineSchema>;
export type CombinedTimelineProject = Infer<
  typeof combinedTimelineProjectSchema
>;
export type CombinedTimelineItem = Infer<typeof combinedTimelineItemSchema>;
