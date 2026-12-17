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

// Spec docs/spec/work-structure.md WS-4 (plan 0005 W2): an admin builds a
// nested collection and names a lead; the lead links a project; the roll-up
// counts the child's projects; the agent reads it through the Rust MCP front.
async function collectionsTool(token: string) {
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
      params: { name: "collections.list", arguments: {} },
    }),
  });
  expect(response.status).toBe(200);
  const body = await response.json();
  if (!body.result?.structuredContent)
    throw new Error(`collections.list: ${JSON.stringify(body)}`);
  return body.result.structuredContent.result as {
    name: string;
    kind: string;
    parentId: string | null;
    projectIds: string[];
    rollup: { projects: number };
  }[];
}

test("an admin builds collections that a lead edits and members and agents read", async ({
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
  const newProject = async (name: string) =>
    projectSchema.parse(
      await (
        await page.request.post(`/api/projects?workspaceId=${workspace.id}`, {
          data: { name },
        })
      ).json(),
    );
  const stamp = `${locale} ${Date.now()}`;
  const first = await newProject(`Portfolio project ${stamp}`);
  const second = await newProject(`Initiative project ${stamp}`);
  const issued = await page.request.post("/api/agent-tokens", {
    data: {
      workspaceId: workspace.id,
      memberId: agent.id,
      name: `Collections ${crypto.randomUUID()}`,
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
    // The admin opens Collections from the organization page and builds a
    // portfolio with an initiative inside it.
    await page.goto("/orgs");
    await page.getByTestId("open-collections").click();
    await expect(page).toHaveURL(/\/orgs\/collections$/);
    await expect(page.getByTestId("collections-empty")).toBeVisible();
    const portfolioName = `Portfolio ${locale}`;
    await page.getByTestId("collection-new").click();
    await page.getByTestId("collection-name").fill(portfolioName);
    await page.getByTestId("collection-kind").selectOption("portfolio");
    await page.getByTestId("collection-save").click();
    const detail = page.getByTestId("collection-detail");
    await expect(detail.getByTestId("collection-rename")).toHaveValue(
      portfolioName,
    );
    await detail.getByTestId("collection-add-project").selectOption(first.id);
    await detail.getByTestId("collection-add-project-save").click();
    await expect(detail.getByTestId("collection-projects")).toContainText(
      first.name,
    );
    const initiativeName = `Initiative ${locale}`;
    await page.getByTestId("collection-new").click();
    await page.getByTestId("collection-name").fill(initiativeName);
    await page
      .getByTestId("collection-parent")
      .selectOption({ label: portfolioName });
    await page.getByTestId("collection-save").click();
    await expect(detail.getByTestId("collection-rename")).toHaveValue(
      initiativeName,
    );
    // The portfolio cannot be archived while the initiative is inside it.
    await page
      .getByTestId("collection-row")
      .filter({ hasText: portfolioName })
      .click();
    await expect(detail.getByTestId("collection-archive")).toBeDisabled();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);

    // A member joins and is made the initiative's lead.
    const memberPage = await other.newPage();
    const email = `collections-${crypto.randomUUID()}@example.test`;
    expect(
      (
        await memberPage.request.post("/api/auth/sign-up/email", {
          headers: { Origin: process.env.AUTH_URL! },
          data: {
            name: "Collection lead",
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
    const roster = memberListSchema
      .parse(
        await (
          await page.request.get(`/api/members?workspaceId=${workspace.id}`)
        ).json(),
      )
      .find((item) => item.userId === member.user.id)!;
    await page.reload();
    await page
      .getByTestId("collection-row")
      .filter({ hasText: initiativeName })
      .click();
    await detail.getByTestId("collection-lead").selectOption(roster.id);
    await expect(detail.getByTestId("collection-lead")).toHaveValue(roster.id);

    // The lead links a project to the initiative; the portfolio rolls it up.
    await memberPage.goto("/orgs");
    await memberPage.getByTestId(`workspace-${workspace.id}`).click();
    await memberPage.goto("/orgs/collections");
    await expect(memberPage.getByTestId("collection-new")).toHaveCount(0);
    await memberPage
      .getByTestId("collection-row")
      .filter({ hasText: initiativeName })
      .click();
    const leadDetail = memberPage.getByTestId("collection-detail");
    await expect(leadDetail.getByTestId("collection-lead")).toHaveCount(0);
    await expect(leadDetail.getByTestId("collection-archive")).toHaveCount(0);
    await leadDetail
      .getByTestId("collection-add-project")
      .selectOption(second.id);
    await leadDetail.getByTestId("collection-add-project-save").click();
    await expect(leadDetail.getByTestId("collection-projects")).toContainText(
      second.name,
    );
    await memberPage
      .getByTestId("collection-row")
      .filter({ hasText: portfolioName })
      .click();
    await expect(
      leadDetail.getByTestId("collection-rollup-projects"),
    ).toHaveText("2");
    // The lead does not manage the portfolio.
    await expect(leadDetail.getByTestId("collection-rename")).toHaveCount(0);
    await expect(leadDetail.getByTestId("collection-add-project")).toHaveCount(
      0,
    );

    // The admin's open page follows the lead's change.
    await page
      .getByTestId("collection-row")
      .filter({ hasText: portfolioName })
      .click();
    await expect(detail.getByTestId("collection-rollup-projects")).toHaveText(
      "2",
    );

    // The agent reads both collections and the roll-up.
    await expect
      .poll(async () =>
        (await collectionsTool(token.token)).map((item) => ({
          name: item.name,
          kind: item.kind,
          projects: item.rollup.projects,
        })),
      )
      .toEqual([
        { name: initiativeName, kind: "initiative", projects: 1 },
        { name: portfolioName, kind: "portfolio", projects: 2 },
      ]);
  } finally {
    await page.request.delete(`/api/agent-tokens/${token.id}`);
    await other.close();
  }
});
