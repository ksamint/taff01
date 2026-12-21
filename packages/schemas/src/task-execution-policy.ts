import {
  array,
  boolean,
  type infer as Infer,
  literal,
  minLength,
  refine,
  strictObject,
  string,
  enum as zodEnum,
} from "zod/mini";
import { idSchema, nonnegativeInteger, versionSchema } from "./primitives";

const source = {
  workspaceId: idSchema,
  agentId: idSchema,
  taskVersion: versionSchema,
  version: nonnegativeInteger,
  policyVersion: nonnegativeInteger,
  registryVersion: nonnegativeInteger,
};

export const saveTaskExecutionPolicySchema = strictObject({
  ...source,
  executorIds: array(string()).check(
    minLength(1),
    refine((ids) => new Set(ids).size === ids.length),
  ),
});

export const taskExecutionPolicySchema = strictObject({
  ...source,
  taskId: idSchema,
  previewOnly: literal(true),
  restricted: boolean(),
  policyRestricted: boolean(),
  stale: boolean(),
  executors: array(
    strictObject({
      id: string(),
      name: string(),
      kind: zodEnum(["external", "managed"]),
      enabled: literal(true),
    }),
  ),
  executorIds: array(string()),
});
export type TaskExecutionDraft = Infer<typeof taskExecutionPolicySchema>;
