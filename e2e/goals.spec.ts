import { expect, test } from "@playwright/test";
import {
  issuedAgentTokenSchema,
  issuedWorkspaceInviteSchema,
  memberListSchema,
  meSchema,
  projectSchema,
} from "../packages/schemas/src/index";
import { freshAccount, type TestLocale } from "./support/account";
import { verifyTestEmail } from "./support/email-verification";

// Spec docs/spec/work-structure.md WS-5 (plan 0005 W3): the owner of a goal
// records values and links a project; a member reads it without changing it
// and creates their own; the agent reads both through the Rust MCP front.
async function goalsTool(token: string) {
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
      params: { name: "goals.list", arguments: {} },
    }),
  });
  expect(response.status).toBe(200);
  const body = await response.json();
  if (!body.result?.structuredContent)
    throw new Error(`goals.list: ${JSON.stringify(body)}`);
  return body.result.structuredContent.result as {
    name: string;
    currentValue: number;
    links: { projectId: string | null }[];
  }[];
}

test("an owner measures a goal that members and agents read", async ({
  page,
  browser,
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
        data: { name: `Goal project ${locale} ${Date.now()}` },
      })
    ).json(),
  );
  const issued = await page.request.post("/api/agent-tokens", {
    data: {
      workspaceId: workspace.id,
      memberId: agent.id,
      name: `Goals ${crypto.randomUUID()}`,
      scopes: ["tasks:read"],
    },
  });
  expect(issued.status()).toBe(201);
  const token = issuedAgentTokenSchema.parse(await issued.json());
  const other = await browser.newContext({
    baseURL: process.env.AUTH_URL,
    locale: locale === "en" ? "en-US" : locale,
  });
  try {
    // The admin opens Goals from the organization page and creates one.
    await page.goto("/orgs");
    await page.getByTestId("open-goals").click();
    await expect(page).toHaveURL(/\/orgs\/goals$/);
    await expect(page.getByTestId("goals-empty")).toBeVisible();
    const goalName = `Signed customers ${locale}`;
    await page.getByTestId("goal-new").click();
    await page.getByTestId("goal-name").fill(goalName);
    await page.getByTestId("goal-start").fill("10");
    await page.getByTestId("goal-target").fill("50");
    await page.getByTestId("goal-save").click();
    const detail = page.getByTestId("goal-detail");
    await expect(detail.getByTestId("goal-rename")).toHaveValue(goalName);
    await expect(detail.getByTestId("goal-progress")).toHaveText("0%");

    // The owner records a value and links the project.
    await detail.getByTestId("goal-value").fill("30");
    await detail.getByTestId("goal-note").fill("Q1");
    await detail.getByTestId("goal-value-save").click();
    await expect(detail.getByTestId("goal-progress")).toHaveText("50%");
    await expect(detail.getByTestId("goal-history")).toContainText("Q1");
    await detail
      .getByTestId("goal-add-link")
      .selectOption(`project:${project.id}`);
    await detail.getByTestId("goal-add-link-save").click();
    await expect(detail.getByTestId("goal-links")).toContainText(project.name);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);

    // A member joins, reads the goal without changing it and creates their own.
    const memberPage = await other.newPage();
    const email = `goals-${crypto.randomUUID()}@example.test`;
    expect(
      (
        await memberPage.request.post("/api/auth/sign-up/email", {
          headers: { Origin: process.env.AUTH_URL! },
          data: {
            name: "Goal reader",
            email,
            password: process.env.DEMO_PASSWORD,
          },
        })
      ).status(),
    ).toBe(200);
    const member = meSchema.parse(
      await (await memberPage.request.get("/api/me")).json(),
    );
    await verifyTestEmail(memberPage, member.user.id);
    const invite = issuedWorkspaceInviteSchema.parse(
      await (
        await page.request.post(`/api/workspaces/${workspace.id}/invites`, {
          data: { email, role: "member" },
        })
      ).json(),
    );
    expect(
      (
        await memberPage.request.post("/api/workspace-invites/accept", {
          data: { token: invite.token },
        })
      ).status(),
    ).toBe(200);
    await memberPage.goto("/orgs");
    await memberPage.getByTestId(`workspace-${workspace.id}`).click();
    await memberPage.goto("/orgs/goals");
    await memberPage
      .getByTestId("goal-row")
      .filter({ hasText: goalName })
      .click();
    const readDetail = memberPage.getByTestId("goal-detail");
    await expect(readDetail.getByTestId("goal-progress")).toHaveText("50%");
    await expect(readDetail.getByTestId("goal-rename")).toHaveCount(0);
    await expect(readDetail.getByTestId("goal-value")).toHaveCount(0);
    await expect(readDetail.getByTestId("goal-owner")).toHaveCount(0);
    await expect(readDetail.getByTestId("goal-history")).toContainText("Q1");
    const ownName = `Reader goal ${locale}`;
    await memberPage.getByTestId("goal-new").click();
    await memberPage.getByTestId("goal-name").fill(ownName);
    await memberPage.getByTestId("goal-target").fill("5");
    await memberPage.getByTestId("goal-unit").fill("%");
    await memberPage.getByTestId("goal-save").click();
    await expect(readDetail.getByTestId("goal-value")).toBeVisible();

    // The admin's open page follows the member's new goal.
    await expect(
      page.getByTestId("goal-row").filter({ hasText: ownName }),
    ).toBeVisible();

    // The agent reads both goals with their current values and links.
    await expect
      .poll(async () =>
        (await goalsTool(token.token)).map((item) => ({
          name: item.name,
          current: item.currentValue,
          links: item.links.map((link) => link.projectId),
        })),
      )
      .toEqual(
        [
          { name: goalName, current: 30, links: [project.id] },
          { name: ownName, current: 0, links: [] },
        ].sort((a, b) =>
          a.name.toLowerCase().localeCompare(b.name.toLowerCase()),
        ),
      );
  } finally {
    await page.request.delete(`/api/agent-tokens/${token.id}`);
    await other.close();
  }
});
