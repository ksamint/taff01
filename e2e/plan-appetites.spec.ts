import { expect, test } from "@playwright/test";
import {
  issuedAgentTokenSchema,
  memberListSchema,
  projectSchema,
  taskSchema,
} from "../packages/schemas/src/index";
import { freshAccount, type TestLocale } from "./support/account";
import { verifyTestEmail } from "./support/email-verification";

// Spec docs/spec/planning-time.md PT-4 (plan 0005 T4): an admin sets an
// appetite on the project timeline that the plan overruns, marks tasks
// must-have and nice-to-have, sees the nice-to-have task flagged for review on
// the panel and the Gantt, widens the appetite until the plan fits, and the
// agent reads the same through the Rust MCP front.
async function appetitesTool(token: string, projectId: string) {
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
      params: { name: "projects.appetites.list", arguments: { projectId } },
    }),
  });
  expect(response.status).toBe(200);
  const body = await response.json();
  if (!body.result?.structuredContent)
    throw new Error(`projects.appetites.list: ${JSON.stringify(body)}`);
  return body.result.structuredContent.result as {
    days: number;
    overDays: number;
    tasks: { importance: string; review: boolean }[];
  }[];
}

test("an appetite flags nice-to-have scope while the plan runs over it", async ({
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
        data: { name: `Appetite project ${locale} ${Date.now()}` },
      })
    ).json(),
  );
  const task = async (title: string, startDate: string) => {
    const created = await page.request.post("/api/tasks", {
      data: {
        workspaceId: workspace.id,
        ownerId: workspace.memberId,
        projectId: project.id,
        title,
      },
    });
    expect(created.status()).toBe(201);
    const made = taskSchema.parse(await created.json());
    expect(
      (
        await page.request.patch(`/api/tasks/${made.id}/plan`, {
          data: { startDate, durationDays: 3 },
        })
      ).status(),
    ).toBe(200);
    return made;
  };
  await task(`Design ${locale}`, "2027-03-01");
  await task(`Build ${locale}`, "2027-03-08");
  const polish = await task(`Polish ${locale}`, "2027-03-15");
  const issued = await page.request.post("/api/agent-tokens", {
    data: {
      workspaceId: workspace.id,
      memberId: agent.id,
      name: `Appetites ${crypto.randomUUID()}`,
      scopes: ["tasks:read"],
    },
  });
  expect(issued.status()).toBe(201);
  const token = issuedAgentTokenSchema.parse(await issued.json());
  try {
    // The admin gives the whole project five days; the plan runs over.
    await page.goto(`/projects/${project.id}?view=timeline`);
    const panel = page.getByTestId("plan-appetites");
    await expect(panel.getByTestId("appetites-empty")).toBeVisible();
    await panel.getByTestId("appetite-days").fill("5");
    await panel.getByTestId("appetite-create").click();
    const card = panel.getByTestId("appetite");
    await expect(card).toHaveCount(1);
    await expect(card).not.toHaveAttribute("data-over", "0");
    await expect(card.getByTestId("appetite-no-scope")).toBeVisible();

    // Two must-haves and one nice-to-have.
    const add = async (title: string, importance: "must" | "nice") => {
      await card
        .getByTestId("appetite-add-task")
        .selectOption({ label: title });
      await card
        .getByTestId("appetite-add-importance")
        .selectOption(importance);
      await card.getByTestId("appetite-add").click();
      await expect(
        card.getByTestId("appetite-task").filter({ hasText: title }),
      ).toHaveCount(1);
    };
    await add(`Design ${locale}`, "must");
    await add(`Build ${locale}`, "must");
    await add(`Polish ${locale}`, "nice");
    const flagged = card.locator(
      '[data-testid="appetite-task"][data-review="true"]',
    );
    await expect(flagged).toHaveCount(1);
    await expect(flagged).toContainText(`Polish ${locale}`);
    await expect(flagged.getByTestId("appetite-review")).toBeVisible();
    await expect(
      page.locator(`[data-testid="timeline-bar"][data-id="${polish.id}"]`),
    ).toHaveClass(/is-review/);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);

    // Sixty days hold the plan: nothing is flagged, and no date moved.
    await card.getByTestId("appetite-edit-days").fill("60");
    await card.getByTestId("appetite-save").click();
    await expect(panel.getByTestId("appetite")).toHaveAttribute(
      "data-over",
      "0",
    );
    await expect(
      panel.locator('[data-testid="appetite-task"][data-review="true"]'),
    ).toHaveCount(0);
    await expect(
      page.locator(`[data-testid="timeline-bar"][data-id="${polish.id}"]`),
    ).not.toHaveClass(/is-review/);
    await expect(
      page.locator(`[data-testid="timeline-bar"][data-id="${polish.id}"]`),
    ).toHaveAttribute("data-start", "2027-03-15");

    // The agent reads the same appetite.
    await expect
      .poll(async () =>
        (await appetitesTool(token.token, project.id)).map((item) => ({
          days: item.days,
          over: item.overDays,
          scope: item.tasks.map((scoped) => scoped.importance),
          review: item.tasks.some((scoped) => scoped.review),
        })),
      )
      .toEqual([
        {
          days: 60,
          over: 0,
          scope: ["must", "must", "nice"],
          review: false,
        },
      ]);
  } finally {
    await page.request.delete(`/api/agent-tokens/${token.id}`);
  }
});
