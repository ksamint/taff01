// The Rust-only Agent routes have no Hono registration. Publish the same
// wire schemas consumed by the screens, indexed by HTTP method and route.
import {
  agentOperationsSchema,
  agentPreviewInputSchema,
  agentPreviewSchema,
  agentRevisionsSchema,
  completionEvidenceSchema,
  completionHistorySchema,
  memoryProposalDecisionSchema,
  memoryProposalListSchema,
  memoryProposalScanSchema,
  memoryProposalSchema,
  rehearsalInputSchema,
  rehearsalSchema,
  retrospectiveSchema,
  saveAgentOperationsSchema,
  saveTaskExecutionPolicySchema,
  taskExecutionPolicySchema,
} from "@taff/schemas";
import { nullable, strictObject } from "zod/mini";
import { type $ZodType, toJSONSchema } from "zod/v4/core";
import {
  idSchema,
  versionSchema,
} from "../../../packages/schemas/src/primitives";

const scope = strictObject({ workspaceId: idSchema });
function wire(input: $ZodType | null, output: $ZodType) {
  return {
    input: input && toJSONSchema(input, { target: "draft-7", io: "input" }),
    output: toJSONSchema(output, { target: "draft-7", io: "output" }),
  };
}
export function agentContracts() {
  return {
    "GET /api/agent-operations": wire(scope, agentOperationsSchema),
    "PUT /api/agent-operations": wire(
      saveAgentOperationsSchema,
      agentOperationsSchema,
    ),
    "POST /api/agent-operations/preview": wire(
      agentPreviewInputSchema,
      agentPreviewSchema,
    ),
    "GET /api/agent-operations/revisions": wire(
      strictObject({
        workspaceId: idSchema,
        agentId: idSchema,
        before: versionSchema,
      }),
      agentRevisionsSchema,
    ),
    "GET /api/agent-operations/rehearsals": wire(
      scope,
      nullable(rehearsalSchema),
    ),
    "POST /api/agent-operations/rehearsals": wire(
      rehearsalInputSchema,
      rehearsalSchema,
    ),
    "GET /api/tasks/:id/execution-policy": wire(
      null,
      taskExecutionPolicySchema,
    ),
    "PUT /api/tasks/:id/execution-policy": wire(
      saveTaskExecutionPolicySchema,
      taskExecutionPolicySchema,
    ),
    "GET /api/run-reviews": wire(
      memoryProposalScanSchema,
      completionHistorySchema,
    ),
    "GET /api/run-reviews/:id/completion-evidence": wire(
      null,
      completionEvidenceSchema,
    ),
    "POST /api/run-reviews/:id/retrospectives": wire(
      retrospectiveSchema,
      completionEvidenceSchema,
    ),
    "GET /api/agent-memory/proposals": wire(
      memoryProposalScanSchema,
      memoryProposalListSchema,
    ),
    "POST /api/agent-memory/proposals": wire(
      memoryProposalScanSchema,
      memoryProposalListSchema,
    ),
    "POST /api/agent-memory/proposals/:id/decision": wire(
      memoryProposalDecisionSchema,
      memoryProposalSchema,
    ),
  };
}
