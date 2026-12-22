import {
  array,
  boolean,
  type infer as Infer,
  nullable,
  strictObject,
  enum as zodEnum,
} from "zod/mini";
import { boundedText, idSchema, versionSchema } from "./primitives";

export const completionOutcomeSchema = zodEnum([
  "accepted",
  "automatic",
  "unknown",
]);
const retrospectiveDecisionSchema = zodEnum(["approve", "request_changes"]);
export const retrospectiveSchema = strictObject({
  version: versionSchema,
  decision: retrospectiveDecisionSchema,
  reason: boundedText(1000),
});
export const completionEvidenceSchema = strictObject({
  runId: idSchema,
  version: versionSchema,
  outcome: completionOutcomeSchema,
  canReview: boolean(),
  retrospective: nullable(retrospectiveDecisionSchema),
});
export const completionHistorySchema = array(completionEvidenceSchema);
export type CompletionEvidence = Infer<typeof completionEvidenceSchema>;
export type RetrospectiveInput = Infer<typeof retrospectiveSchema>;
