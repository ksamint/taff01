import { expect, test } from "@playwright/test";
import {
  issuedAgentTokenSchema,
  memberListSchema,
  projectSchema,
  taskSchema,
} from "../packages/schemas/src/index";
import { freshAccount, type TestLocale } from "./support/account";
import { verifyTestEmail } from "./support/email-verification";

// Spec docs/spec/planning-time.md PT-1 (plan 0005 T1): an admin saves the
// project's Gantt as a baseline on the timeline, a task then slips two days,
// the timeline shows the slip against the baseline, and the agent reads the
// same variance through the Rust MCP front.
async function baselinesTool(token: string, projectId: string) {
  const origin = process.env.API_RS_INTERNAL_URL;
  if (!origin) throw new Error("API_RS_INTERNAL_URL is required");
  const response = await fetch(new URL("/mcp", origin), {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json, text/event-stream",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "projects.baselines.list", arguments: { projectId } },
    }),
  });
  expect(response.status).toBe(200);
  const body = await response.json();
  if (!body.result?.structuredContent)
    throw new Error(`projects.baselines.list: ${JSON.stringify(body)}`);
  return body.result.structuredContent.result as {
    baselines: { name: string }[];
    latest: {
      summary: { moved: number; finishVarianceDays: number | null };
    } | null;
  };
}

test("an admin saves a baseline and the timeline shows later slips against it", async ({
  page,
}, info) => {
  test.setTimeout(150_000);
  const locale = info.project.name as TestLocale;
  const admin = await freshAccount(page, locale);
  await verifyTestEmail(page, admin.user.id);
  const workspace = admin.workspaces[0]!;
  const members = memberListSchema.parse(
    await (
      await page.request.get(`/api/members?workspaceId=${workspace.id}`)
    ).json(),
  );
  const agent = members.find((member) => member.kind === "agent");
  if (!agent) throw new Error("A default agent is required");
  const project = projectSchema.parse(
    await (
      await page.request.post(`/api/projects?workspaceId=${workspace.id}`, {
        data: { name: `Baseline project ${locale} ${Date.now()}` },
      })
    ).json(),
  );
  const task = async (title: string) => {
    const created = await page.request.post("/api/tasks", {
      data: {
        workspaceId: workspace.id,
        ownerId: workspace.memberId,
        projectId: project.id,
        title,
      },
    });
    expect(created.status()).toBe(201);
    return taskSchema.parse(await created.json());
  };
  const plan = async (taskId: string, startDate: string, version?: number) =>
    expect(
      (
        await page.request.patch(`/api/tasks/${taskId}/plan`, {
          data: { version, startDate, durationDays: 3 },
        })
      ).status(),
    ).toBe(200);
  const design = await task(`Design ${locale}`);
  await task(`Loose ends ${locale}`);
  await plan(design.id, "2027-03-01");
  const issued = await page.request.post("/api/agent-tokens", {
    data: {
      workspaceId: workspace.id,
      memberId: agent.id,
      name: `Baselines ${crypto.randomUUID()}`,
      scopes: ["tasks:read"],
    },
  });
  expect(issued.status()).toBe(201);
  const token = issuedAgentTokenSchema.parse(await issued.json());
  try {
    // The admin saves the plan as it stands.
    await page.goto(`/projects/${project.id}?view=timeline`);
    const panel = page.getByTestId("plan-baselines");
    await expect(panel.getByTestId("baselines-empty")).toBeVisible();
    await panel.getByTestId("baseline-name").fill("Approved plan");
    await panel.getByTestId("baseline-save").click();
    await expect(panel.getByTestId("baseline-summary")).toBeVisible();
    await expect(
      panel.locator('[data-testid="baseline-row"][data-change="unscheduled"]'),
    ).toHaveCount(1);
    await expect(
      panel.locator('[data-testid="baseline-row"][data-change="moved"]'),
    ).toHaveCount(0);

    // The task slips two days; the timeline shows it against the baseline.
    await plan(design.id, "2027-03-03", 1);
    await page.reload();
    const moved = page
      .getByTestId("plan-baselines")
      .locator('[data-testid="baseline-row"][data-change="moved"]');
    await expect(moved).toHaveCount(1);
    await expect(moved).toContainText(`Design ${locale}`);
    await expect(moved).toContainText("+2");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);

    // The agent reads the same slip.
    await expect
      .poll(async () => {
        const read = await baselinesTool(token.token, project.id);
        return {
          names: read.baselines.map((item) => item.name),
          moved: read.latest?.summary.moved,
          finish: read.latest?.summary.finishVarianceDays,
        };
      })
      .toEqual({ names: ["Approved plan"], moved: 1, finish: 2 });
  } finally {
    await page.request.delete(`/api/agent-tokens/${token.id}`);
  }
});
