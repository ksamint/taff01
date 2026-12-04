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

// Teams (plan 0005 W1, spec work-structure.md WS-3). A team groups members and
// projects inside one organization; it hides nothing and grants nothing.
const name = string().check(
  refine(
    (value) =>
      !value.includes("\0") &&
      value.trim().length > 0 &&
      Array.from(value).length <= 80,
  ),
);
const version = int().check(minimum(1));
export const teamSchema = strictObject({
  id: idSchema,
  workspaceId: idSchema,
  name,
  leadMemberId: nullable(idSchema),
  version,
  archivedAt: nullable(iso.datetime()),
  memberIds: array(idSchema).check(maxLength(500)),
  projectIds: array(idSchema).check(maxLength(500)),
  updatedAt: iso.datetime(),
});
export const teamListSchema = array(teamSchema);
export const teamInputSchema = strictObject({
  workspaceId: idSchema,
  name,
  leadMemberId: optional(nullable(idSchema)),
});
export const teamEditSchema = strictObject({
  version,
  name,
  leadMemberId: nullable(idSchema),
  archived: boolean(),
});
export type Team = Infer<typeof teamSchema>;
export type TeamEdit = Infer<typeof teamEditSchema>;
