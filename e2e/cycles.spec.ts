import { expect, test } from "@playwright/test";
import {
  issuedAgentTokenSchema,
  memberListSchema,
  projectSchema,
  taskSchema,
  teamSchema,
} from "../packages/schemas/src/index";
import { freshAccount, type TestLocale } from "./support/account";
import { verifyTestEmail } from "./support/email-verification";

// Spec docs/spec/planning-time.md PT-3 (plan 0005 T3): an admin plans a
// team's cycles under Organizations, puts tasks in one, closes it so the
// unfinished task moves to the next cycle, and an agent reads the cycles
// through the Rust MCP front.
async function cyclesTool(token: string, teamId: string) {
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
      params: { name: "cycles.list", arguments: { teamId } },
    }),
  });
  expect(response.status).toBe(200);
  const body = await response.json();
  if (!body.result?.structuredContent)
    throw new Error(`cycles.list: ${JSON.stringify(body)}`);
  return body.result.structuredContent.result as {
    cycle: { name: string; closedAt: string | null };
    tasks: { title: string }[];
  }[];
}

test("an admin plans cycles and closing one carries unfinished work over", async ({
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
  const stamp = Date.now();
  const project = projectSchema.parse(
    await (
      await page.request.post(`/api/projects?workspaceId=${workspace.id}`, {
        data: { name: `Cycle project ${locale} ${stamp}` },
      })
    ).json(),
  );
  const created = await page.request.post("/api/teams", {
    data: { workspaceId: workspace.id, name: `Squad ${locale} ${stamp}` },
  });
  expect(created.status()).toBe(201);
  const team = teamSchema.parse(await created.json());
  expect(
    (
      await page.request.put(`/api/teams/${team.id}/projects/${project.id}`)
    ).status(),
  ).toBe(200);
  const task = async (title: string) => {
    const response = await page.request.post("/api/tasks", {
      data: {
        workspaceId: workspace.id,
        ownerId: workspace.memberId,
        projectId: project.id,
        title,
      },
    });
    expect(response.status()).toBe(201);
    return taskSchema.parse(await response.json());
  };
  const open = await task(`Open work ${locale}`);
  const shipped = await task(`Shipped work ${locale}`);
  const issued = await page.request.post("/api/agent-tokens", {
    data: {
      workspaceId: workspace.id,
      memberId: agent.id,
      name: `Cycles ${crypto.randomUUID()}`,
      scopes: ["tasks:read"],
    },
  });
  expect(issued.status()).toBe(201);
  const token = issuedAgentTokenSchema.parse(await issued.json());
  try {
    await page.goto("/orgs");
    await page.getByTestId("open-cycles").click();
    await expect(page).toHaveURL(/\/orgs\/cycles$/);
    await expect(page.getByTestId("cycles-empty")).toBeVisible();
    const add = async (name: string, start: string, end: string) => {
      await page.getByTestId("cycle-name").fill(name);
      await page.getByTestId("cycle-start").fill(start);
      await page.getByTestId("cycle-end").fill(end);
      await page.getByTestId("cycle-create").click();
      await expect(
        page.getByTestId("cycle-item").filter({ hasText: name }),
      ).toBeVisible();
    };
    await add("Sprint 2", "2027-03-15", "2027-03-26");
    await add("Sprint 1", "2027-03-01", "2027-03-12");

    // Both tasks go into Sprint 1.
    await page
      .getByTestId("cycle-item")
      .filter({ hasText: "Sprint 1" })
      .click();
    const detail = page.getByTestId("cycle-detail");
    await expect(detail).toContainText("Sprint 1");
    for (const item of [open, shipped]) {
      await detail.getByTestId("cycle-add-select").selectOption(item.id);
      await detail.getByTestId("cycle-add").click();
      await expect(
        detail.getByTestId("cycle-task").filter({ hasText: item.title }),
      ).toBeVisible();
    }
    expect(
      (
        await page.request.patch(`/api/tasks/${shipped.id}`, {
          data: { status: "done", version: shipped.version },
        })
      ).status(),
    ).toBe(200);
    await page.reload();
    await page
      .getByTestId("cycle-item")
      .filter({ hasText: "Sprint 1" })
      .click();
    await expect(
      detail.locator('[data-testid="cycle-task"][data-status="done"]'),
    ).toHaveCount(1);

    // Closing Sprint 1 moves the unfinished task to Sprint 2.
    await expect(detail.getByTestId("cycle-next")).toHaveValue(/.+/);
    await detail.getByTestId("cycle-close").click();
    await expect(detail.getByTestId("cycle-carried")).toBeVisible();
    await expect(detail.getByTestId("cycle-close-form")).toHaveCount(0);
    await page
      .getByTestId("cycle-item")
      .filter({ hasText: "Sprint 2" })
      .click();
    await expect(detail.getByTestId("cycle-task")).toHaveCount(1);
    await expect(detail.getByTestId("cycle-task")).toContainText(open.title);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);

    // The agent reads both cycles, the closed one with its history.
    await expect
      .poll(async () =>
        (await cyclesTool(token.token, team.id)).map((item) => ({
          name: item.cycle.name,
          closed: item.cycle.closedAt !== null,
          tasks: item.tasks.length,
        })),
      )
      .toEqual([
        { name: "Sprint 2", closed: false, tasks: 1 },
        { name: "Sprint 1", closed: true, tasks: 2 },
      ]);
  } finally {
    await page.request.delete(`/api/agent-tokens/${token.id}`);
  }
});
