import {
  array,
  boolean,
  enum as enumOf,
  type infer as Infer,
  int,
  iso,
  literal,
  minimum,
  nullable,
  optional,
  refine,
  strictObject,
  string,
  union,
} from "zod/mini";
import { idSchema } from "./primitives";

// Agent memory (plan 0006 G1). Notes a person proposes or approves; an agent
// reads only approved notes through the agents.memory.list tool.
const body = string().check(
  refine(
    (value) =>
      !value.includes("\0") &&
      value.trim().length > 0 &&
      Array.from(value).length <= 500,
  ),
);
export const agentMemorySchema = strictObject({
  id: idSchema,
  workspaceId: idSchema,
  agentId: idSchema,
  body,
  status: enumOf(["proposed", "approved"]),
  proposedBy: idSchema,
  approvedBy: nullable(idSchema),
  approvedAt: nullable(iso.datetime()),
  createdAt: iso.datetime(),
});
export const agentMemoryListSchema = array(agentMemorySchema);
export const agentMemoryInputSchema = strictObject({ agentId: idSchema, body });
export const agentMemoryEditSchema = strictObject({ body });
export type AgentMemory = Infer<typeof agentMemorySchema>;

export const memoryProposalScanSchema = strictObject({ agentId: idSchema });
export const memoryProposalDecisionSchema = union([
  strictObject({ decision: literal("approve"), body: optional(body) }),
  strictObject({ decision: literal("reject") }),
]);
export const memoryProposalSchema = strictObject({
  id: idSchema,
  workspaceId: idSchema,
  agentId: idSchema,
  runId: idSchema,
  runVersion: int().check(minimum(1)),
  signal: enumOf(["accepted", "corrected"]),
  status: enumOf(["pending", "approved", "rejected"]),
  memoryId: nullable(idSchema),
  duplicate: boolean(),
  body,
  createdAt: iso.datetime(),
  decidedAt: nullable(iso.datetime()),
  decidedBy: nullable(idSchema),
});
export const memoryProposalListSchema = array(memoryProposalSchema);
export type MemoryProposal = Infer<typeof memoryProposalSchema>;
