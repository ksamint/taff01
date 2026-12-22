import {
  array,
  boolean,
  type infer as Infer,
  int,
  literal,
  maximum,
  minimum,
  nullable,
  optional,
  strictObject,
  string,
  union,
} from "zod/mini";
import { idSchema } from "./primitives";

const micros = int().check(minimum(0), maximum(Number.MAX_SAFE_INTEGER));
export const agentRevisionsSchema = array(
  strictObject({
    version: int().check(minimum(1)),
    instructions: string(),
    deliverable: string(),
  }),
);
const provider = strictObject({
  id: string(),
  name: string(),
  model: string(),
  enabled: boolean(),
});
const agentPolicySchema = strictObject({
  hold: boolean(),
  restricted: boolean(),
  budgetMicros: micros,
  grants: array(
    strictObject({
      providerId: string(),
      categories: array(string()),
      enabled: boolean(),
    }),
  ),
  executors: array(
    strictObject({
      id: string(),
      name: string(),
      kind: union([literal("external"), literal("managed")]),
      enabled: boolean(),
    }),
  ),
  definitions: array(
    strictObject({
      agentId: idSchema,
      instructions: string(),
      deliverable: optional(string()),
      tools: array(string()),
      executorIds: array(string()),
      providerId: nullable(string()),
      trigger: union([
        literal("manual"),
        literal("assignment"),
        literal("label"),
        literal("state"),
      ]),
      condition: string(),
      budgetMicros: micros,
    }),
  ),
  handoffs: array(strictObject({ from: idSchema, to: idSchema })),
});
const revision = {
  workspaceId: idSchema,
  version: micros,
  registryVersion: micros,
};
export const agentOperationsSchema = strictObject({
  ...revision,
  systemAdmin: boolean(),
  agents: array(strictObject({ id: idSchema, name: string() })),
  tools: array(string()),
  providers: array(provider),
  policy: agentPolicySchema,
});
export const saveAgentOperationsSchema = strictObject({
  ...revision,
  policy: agentPolicySchema,
  providers: optional(array(provider)),
});
export const agentPreviewInputSchema = strictObject({
  ...revision,
  agentId: idSchema,
  executorIds: array(string()),
  category: string(),
  event: optional(
    union([
      literal("manual"),
      literal("assignment"),
      literal("state"),
      literal("label"),
    ]),
  ),
  value: optional(string()),
});
export const agentPreviewSchema = strictObject({
  reason: union([
    literal("matched"),
    literal("eventMismatch"),
    literal("noBudget"),
    literal("onHold"),
    literal("noEligible"),
  ]),
  eligible: array(string()),
  restricted: boolean(),
  blocked: boolean(),
  budgetMicros: micros,
});
export type AgentPolicy = Infer<typeof agentPolicySchema>;
export type AgentOperations = Infer<typeof agentOperationsSchema>;
export type AgentPreview = Infer<typeof agentPreviewSchema>;
