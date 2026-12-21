import { describe, expect, it } from "vitest";
import { completionHistorySchema, retrospectiveSchema } from "./run-review";

describe("Historical Agent completion", () => {
  it("keeps automatic completion distinct from an approval made later", () => {
    const item = {
      runId: "75918e29-2499-43ac-89df-312ffbd439a1",
      version: 4,
      canReview: false,
      outcome: "automatic",
      retrospective: "approve",
    };
    expect(completionHistorySchema.parse([item])).toEqual([item]);
    expect(
      completionHistorySchema.safeParse([{ ...item, reason: "private" }])
        .success,
    ).toBe(false);
    expect(
      completionHistorySchema.safeParse([{ ...item, outcome: "completed" }])
        .success,
    ).toBe(false);
  });
  it("requires a reason and a version, and leaves reviewer identity to the session", () => {
    const input = {
      version: 4,
      decision: "request_changes",
      reason: "  Value mismatched  ",
    };
    expect(retrospectiveSchema.parse(input).reason).toBe("Value mismatched");
    for (const invalid of [
      { reason: "  " },
      { reason: "x".repeat(1001) },
      { version: 0 },
      { decision: "complete" },
      { reviewerId: "owner" },
    ]) {
      expect(
        retrospectiveSchema.safeParse({ ...input, ...invalid }).success,
      ).toBe(false);
    }
  });
});
