import {
  array,
  enum as enumOf,
  type infer as Infer,
  iso,
  nullable,
  refine,
  strictObject,
  string,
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
