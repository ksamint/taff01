import { expect, test } from "@playwright/test";
import {
  issuedAgentTokenSchema,
  memberListSchema,
  projectSchema,
  taskSchema,
} from "../packages/schemas/src/index";
import { freshAccount, type TestLocale } from "./support/account";
import { verifyTestEmail } from "./support/email-verification";

// Spec docs/spec/planning-time.md PT-5 (plan 0005 T5): an admin places a
// phase on the hill chart of the project timeline, records the same position
// again and sees the dot flagged as not moved, moves it on, places a parent
// task, and the agent reads the same hill through the Rust MCP front.
async function hillTool(token: string, projectId: string) {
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
      params: { name: "projects.hill.list", arguments: { projectId } },
    }),
  });
  expect(response.status).toBe(200);
  const body = await response.json();
  if (!body.result?.structuredContent)
    throw new Error(`projects.hill.list: ${JSON.stringify(body)}`);
  return body.result.structuredContent.result as {
    targets: {
      kind: string;
      name: string;
      position: number | null;
      stale: boolean;
      pointCount: number;
    }[];
  };
}

test("the hill chart keeps each move and flags a dot that did not move", async ({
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
        data: { name: `Hill project ${locale} ${Date.now()}` },
      })
    ).json(),
  );
  for (const [name, start, end] of [
    ["Discovery", "2027-03-01", "2027-03-12"],
    ["Build", "2027-03-15", "2027-04-09"],
  ]) {
    const phase = await page.request.post("/api/project-phases", {
      data: { projectId: project.id, name, start, end },
    });
    expect(phase.status()).toBe(201);
  }
  const task = async (title: string, parentId?: string) => {
    const created = await page.request.post("/api/tasks", {
      data: {
        workspaceId: workspace.id,
        ownerId: workspace.memberId,
        projectId: project.id,
        title,
        parentId,
      },
    });
    expect(created.status()).toBe(201);
    return taskSchema.parse(await created.json());
  };
  const checkout = await task(`Checkout ${locale}`);
  await task(`Payment form ${locale}`, checkout.id);
  const issued = await page.request.post("/api/agent-tokens", {
    data: {
      workspaceId: workspace.id,
      memberId: agent.id,
      name: `Hill ${crypto.randomUUID()}`,
      scopes: ["tasks:read"],
    },
  });
  expect(issued.status()).toBe(201);
  const token = issuedAgentTokenSchema.parse(await issued.json());
  try {
    await page.goto(`/projects/${project.id}?view=timeline`);
    const panel = page.getByTestId("plan-hill");
    const targets = panel.getByTestId("hill-target");
    await expect(targets).toHaveCount(3);
    await expect(panel.locator('[data-kind="phase"]')).toHaveCount(2);
    await expect(panel.getByTestId("hill-dot")).toHaveCount(0);
    const discovery = targets.filter({ hasText: "Discovery" });
    const record = async (row: typeof discovery, value: string) => {
      await row.getByTestId("hill-slider").fill(value);
      await row.getByTestId("hill-record").click();
      await expect(row.getByTestId("hill-position")).toContainText(value);
    };

    // Placing a phase draws its dot; the same position twice flags it.
    await record(discovery, "30");
    await expect(panel.getByTestId("hill-dot")).toHaveAttribute(
      "data-position",
      "30",
    );
    await expect(discovery.getByTestId("hill-stale")).toHaveCount(0);
    const again = targets.filter({ hasText: "Discovery" });
    await again.getByTestId("hill-record").click();
    await expect(again.getByTestId("hill-stale")).toBeVisible();
    await expect(panel.getByTestId("hill-dot")).toHaveClass(/is-stale/);

    // Moving on clears the flag and keeps the history.
    const onward = targets.filter({ hasText: "Discovery" });
    await record(onward, "70");
    await expect(onward.getByTestId("hill-stale")).toHaveCount(0);
    await expect(onward.getByTestId("hill-history")).toContainText("70");
    await expect(onward.getByTestId("hill-history")).toContainText("30");

    // A parent task sits on the same hill.
    await record(targets.filter({ hasText: `Checkout ${locale}` }), "20");
    await expect(panel.getByTestId("hill-dot")).toHaveCount(2);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);

    // The agent reads the same hill.
    await expect
      .poll(async () =>
        (await hillTool(token.token, project.id)).targets.map((target) => ({
          kind: target.kind,
          position: target.position,
          stale: target.stale,
          points: target.pointCount,
        })),
      )
      .toEqual([
        { kind: "phase", position: 70, stale: false, points: 3 },
        { kind: "phase", position: null, stale: false, points: 0 },
        { kind: "task", position: 20, stale: false, points: 1 },
      ]);
  } finally {
    await page.request.delete(`/api/agent-tokens/${token.id}`);
  }
});
