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
  optional,
  refine,
  strictObject,
  string,
} from "zod/mini";
import { idSchema } from "./primitives";

// Collections of projects (plan 0005 W2, spec work-structure.md WS-4). An
// initiative or a portfolio, nested at most three levels; it hides nothing
// and grants nothing.
const name = string().check(
  refine(
    (value) =>
      !value.includes("\0") &&
      value.trim().length > 0 &&
      Array.from(value).length <= 80,
  ),
);
const version = int().check(minimum(1));
const count = int().check(minimum(0));
export const collectionKindSchema = enumOf(["initiative", "portfolio"]);
export const collectionRollupSchema = strictObject({
  projects: count,
  tasks: count,
  done: count,
  overdue: count,
  onTrack: count,
  atRisk: count,
  offTrack: count,
  unrated: count,
});
export const collectionSchema = strictObject({
  id: idSchema,
  workspaceId: idSchema,
  kind: collectionKindSchema,
  name,
  parentId: nullable(idSchema),
  leadMemberId: nullable(idSchema),
  version,
  archivedAt: nullable(iso.datetime()),
  projectIds: array(idSchema).check(maxLength(200)),
  rollup: collectionRollupSchema,
  updatedAt: iso.datetime(),
});
export const collectionListSchema = array(collectionSchema);
export const collectionInputSchema = strictObject({
  workspaceId: idSchema,
  kind: collectionKindSchema,
  name,
  parentId: optional(nullable(idSchema)),
  leadMemberId: optional(nullable(idSchema)),
});
export const collectionEditSchema = strictObject({
  version,
  kind: collectionKindSchema,
  name,
  parentId: nullable(idSchema),
  leadMemberId: nullable(idSchema),
  archived: boolean(),
});
export type Collection = Infer<typeof collectionSchema>;
export type CollectionKind = Infer<typeof collectionKindSchema>;
export type CollectionEdit = Infer<typeof collectionEditSchema>;
