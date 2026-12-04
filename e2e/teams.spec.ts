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

// Spec docs/spec/work-structure.md WS-3 (plan 0005 W1): an admin builds a team;
// a member reads it and follows changes live; the agent reads it through the
// Rust MCP front.
async function teamsTool(token: string) {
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
      params: { name: "teams.list", arguments: {} },
    }),
  });
  expect(response.status).toBe(200);
  const body = await response.json();
  if (!body.result?.structuredContent)
    throw new Error(`teams.list: ${JSON.stringify(body)}`);
  return body.result.structuredContent.result as {
    name: string;
    memberIds: string[];
    projectIds: string[];
  }[];
}

test("an admin builds a team that members and agents read", async ({
  page,
  browser,
}, info) => {
  test.setTimeout(120_000);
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
  const projectName = `Team project ${locale} ${Date.now()}`;
  const project = projectSchema.parse(
    await (
      await page.request.post(`/api/projects?workspaceId=${workspace.id}`, {
        data: { name: projectName },
      })
    ).json(),
  );
  const issued = await page.request.post("/api/agent-tokens", {
    data: {
      workspaceId: workspace.id,
      memberId: agent.id,
      name: `Teams ${crypto.randomUUID()}`,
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
    // The admin opens Teams from the organization page and creates a team.
    await page.goto("/orgs");
    await page.getByTestId("open-teams").click();
    await expect(page).toHaveURL(/\/orgs\/teams$/);
    await page.getByTestId("team-new").click();
    const teamName = `Platform ${locale}`;
    await page.getByTestId("team-name").fill(teamName);
    await page.getByTestId("team-save").click();
    const detail = page.getByTestId("team-detail");
    await expect(detail).toBeVisible();
    await detail.getByTestId("team-add-member").selectOption(agent.id);
    await detail.getByTestId("team-add-member-save").click();
    await expect(detail.getByTestId("team-members")).toContainText(agent.name);
    await detail.getByTestId("team-add-project").selectOption(project.id);
    await detail.getByTestId("team-add-project-save").click();
    await expect(detail.getByTestId("team-projects")).toContainText(
      projectName,
    );
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);

    // The agent reads the team, its roster and its project.
    await expect
      .poll(async () => await teamsTool(token.token))
      .toEqual([
        expect.objectContaining({
          name: teamName,
          memberIds: [agent.id],
          projectIds: [project.id],
        }),
      ]);

    // A member reads the team but cannot change it.
    const memberPage = await other.newPage();
    const email = `teams-${crypto.randomUUID()}@example.test`;
    expect(
      (
        await memberPage.request.post("/api/auth/sign-up/email", {
          headers: { Origin: process.env.AUTH_URL! },
          data: {
            name: "Team member",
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
    await memberPage.goto("/orgs/teams");
    await expect(memberPage.getByTestId("team-new")).toHaveCount(0);
    await memberPage
      .getByTestId("team-row")
      .filter({ hasText: teamName })
      .click();
    const memberDetail = memberPage.getByTestId("team-detail");
    await expect(memberDetail.getByTestId("team-projects")).toContainText(
      projectName,
    );
    await expect(memberDetail.getByTestId("team-add-member")).toHaveCount(0);

    // The admin adds the member; the member's open page follows.
    const roster = memberListSchema
      .parse(
        await (
          await page.request.get(`/api/members?workspaceId=${workspace.id}`)
        ).json(),
      )
      .find((item) => item.userId === member.user.id)!;
    await page.reload();
    await page.getByTestId("team-row").filter({ hasText: teamName }).click();
    await page.getByTestId("team-add-member").selectOption(roster.id);
    await page.getByTestId("team-add-member-save").click();
    await expect(memberDetail.getByTestId("team-members")).toContainText(
      "Team member",
    );
  } finally {
    await page.request.delete(`/api/agent-tokens/${token.id}`);
    await other.close();
  }
});
