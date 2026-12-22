import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";

it("preserves the released default-agent migration and appends approval/project migrations after it", async () => {
  const base = new URL("../migrations/", import.meta.url);
  const journal = JSON.parse(
    await readFile(new URL("meta/_journal.json", base), "utf8"),
  );
  expect(journal.entries[33]).toMatchObject({
    idx: 33,
    tag: "0033_personal_default_agent",
    when: 1792483200001,
  });
  expect(
    createHash("sha256")
      .update(await readFile(new URL("0033_personal_default_agent.sql", base)))
      .digest("hex"),
  ).toBe("93fcf77bf4ef70e4ea99b95c7be4f00029d71acd947d0f2d4119a452a4236f8d");
  const pending = journal.entries.slice(34);
  expect(pending.map((entry: { tag: string }) => entry.tag)).toEqual([
    "0034_trusted_review_receipts",
    "0035_approved_agent_receipts",
    "0036_integration_audit",
    "0037_project_delivery",
    "0038_shareholder_summaries",
    "0039_agent_token_workspaces",
    "0040_token_organization_policy",
    "0041_summary_renders",
    "0042_oauth_refresh_history",
    "0043_oauth_refresh_scopes",
    "0044_project_updates",
    "0045_task_links",
    "0046_task_criteria",
    "0047_time_tracking",
    "0048_project_budgets",
    "0049_project_phases",
    "0050_agent_memories",
    "0051_dashboards",
    "0052_teams",
    "0053_collections",
    "0054_goals",
    "0055_custom_fields",
    "0056_named_states",
    "0057_plan_baselines",
    "0058_cycles",
    "0059_appetites",
    "0060_hill_points",
    "0061_member_capacity",
    "0062_scenarios",
    "0063_agent_operations",
    "0064_agent_rehearsals",
    "0065_memory_proposals",
    "0066_task_execution_policy_drafts",
    "0067_require_human_review",
  ]);
  for (const entry of pending) {
    expect(entry.when).toBeGreaterThan(journal.entries[33].when);
    expect(Number(entry.tag.slice(0, 4))).toBe(entry.idx);
    expect(
      (await readFile(new URL(entry.tag + ".sql", base), "utf8")).length,
    ).toBeGreaterThan(0);
  }
});
