import {
  array,
  boolean,
  enum as enumOf,
  type infer as Infer,
  int,
  iso,
  json,
  maxLength,
  minimum,
  nullable,
  optional,
  refine,
  strictObject,
  string,
} from "zod/mini";
import { idSchema } from "./primitives";

// Custom fields (plan 0005 W6, spec work-structure.md WS-8). An admin defines
// a typed field for tasks or for projects; people who may edit a task or
// manage a project set its values.
const text = (max: number) =>
  string().check(
    refine(
      (value) =>
        !value.includes("\0") &&
        value.trim().length > 0 &&
        Array.from(value.trim()).length <= max,
    ),
  );
const version = int().check(minimum(1));
export const fieldTargetSchema = enumOf(["task", "project"]);
export const fieldTypeSchema = enumOf([
  "text",
  "number",
  "date",
  "choice",
  "person",
  "boolean",
]);
export const fieldChoiceSchema = strictObject({
  id: idSchema,
  label: text(40),
  archived: boolean(),
});
export const fieldChoiceInputSchema = strictObject({
  id: optional(nullable(idSchema)),
  label: text(40),
  archived: optional(boolean()),
});
export const fieldDefinitionSchema = strictObject({
  id: idSchema,
  workspaceId: idSchema,
  target: fieldTargetSchema,
  name: text(60),
  valueType: fieldTypeSchema,
  choices: array(fieldChoiceSchema).check(maxLength(50)),
  version,
  archivedAt: nullable(iso.datetime()),
  updatedAt: iso.datetime(),
});
export const fieldDefinitionListSchema = array(fieldDefinitionSchema);
export const fieldDefinitionInputSchema = strictObject({
  workspaceId: idSchema,
  target: fieldTargetSchema,
  name: text(60),
  valueType: fieldTypeSchema,
  choices: optional(array(fieldChoiceInputSchema).check(maxLength(50))),
});
export const fieldDefinitionEditSchema = strictObject({
  version,
  name: text(60),
  choices: array(fieldChoiceInputSchema).check(maxLength(50)),
  archived: boolean(),
});
export const fieldValueSchema = strictObject({
  definitionId: idSchema,
  targetId: idSchema,
  value: json(),
  version,
  updatedAt: iso.datetime(),
});
export const targetFieldsSchema = strictObject({
  definitions: array(fieldDefinitionSchema).check(maxLength(200)),
  values: array(fieldValueSchema).check(maxLength(200)),
});
export type FieldDefinition = Infer<typeof fieldDefinitionSchema>;
export type FieldTarget = Infer<typeof fieldTargetSchema>;
export type FieldType = Infer<typeof fieldTypeSchema>;
export type FieldValue = Infer<typeof fieldValueSchema>;
export type TargetFields = Infer<typeof targetFieldsSchema>;
