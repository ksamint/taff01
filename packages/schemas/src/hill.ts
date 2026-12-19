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

// Hill positions (plan 0005 T5, spec planning-time.md PT-5): where a phase or
// a parent task stands, 0–50 still figuring it out, 50–100 getting it done.
// Each move appends a point; a dot whose two latest points match is stale.
const position = int().check(minimum(0), maximum(100));
export const hillPointSchema = strictObject({
  id: idSchema,
  position,
  movedBy: nullable(idSchema),
  createdAt: iso.datetime(),
});
export const hillTargetSchema = strictObject({
  kind: enumOf(["phase", "task"]),
  id: idSchema,
  name: string(),
  position: nullable(position),
  stale: boolean(),
  pointCount: int().check(minimum(0)),
  canMove: boolean(),
  history: array(hillPointSchema),
});
export const projectHillSchema = strictObject({
  projectId: idSchema,
  targets: array(hillTargetSchema),
});

export type HillPoint = Infer<typeof hillPointSchema>;
export type HillTarget = Infer<typeof hillTargetSchema>;
export type ProjectHill = Infer<typeof projectHillSchema>;
