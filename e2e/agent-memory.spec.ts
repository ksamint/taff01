import { expect, test } from "@playwright/test";
import {
  issuedAgentTokenSchema,
  issuedWorkspaceInviteSchema,
  memberListSchema,
  meSchema,
} from "../packages/schemas/src/index";
import { freshAccount, type TestLocale } from "./support/account";
import { verifyTestEmail } from "./support/email-verification";

// Spec docs/spec/agent-access.md AM-1 (plan 0006 G1): a member's note waits;
// the agent reads it through the Rust MCP front only after approval.
async function memoryTool(token: string) {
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
      params: { name: "agents.memory.list", arguments: {} },
    }),
  });
  expect(response.status).toBe(200);
  const body = await response.json();
  if (!body.result?.structuredContent)
    throw new Error(`agents.memory.list: ${JSON.stringify(body)}`);
  return body.result.structuredContent.result as { body: string }[];
}

test("a member's memory note reaches the agent only after its supervisor approves", async ({
  page,
  browser,
}, info) => {
  test.setTimeout(120_000);
  const locale = info.project.name as TestLocale;
  const admin = await freshAccount(page, locale);
  await verifyTestEmail(page, admin.user.id);
  const workspace = admin.workspaces[0]!;
  const agent = memberListSchema
    .parse(
      await (
        await page.request.get(`/api/members?workspaceId=${workspace.id}`)
      ).json(),
    )
    .find((member) => member.kind === "agent");
  if (!agent) throw new Error("A default agent is required");

  const other = await browser.newContext({
    baseURL: process.env.AUTH_URL,
    locale: locale === "en" ? "en-US" : locale,
  });
  const issued = await page.request.post("/api/agent-tokens", {
    data: {
      workspaceId: workspace.id,
      memberId: agent.id,
      name: `Memory ${crypto.randomUUID()}`,
      scopes: ["tasks:read"],
    },
  });
  expect(issued.status()).toBe(201);
  const token = issuedAgentTokenSchema.parse(await issued.json());
  try {
    // A member suggests a note on the agent page; it waits for approval.
    const memberPage = await other.newPage();
    const email = `memory-${crypto.randomUUID()}@example.test`;
    expect(
      (
        await memberPage.request.post("/api/auth/sign-up/email", {
          headers: { Origin: process.env.AUTH_URL! },
          data: {
            name: "Memory member",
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
    await memberPage.goto(`/agents/${agent.id}`);
    const section = memberPage.getByTestId("agent-memory");
    await expect(section).toBeVisible();
    const text = `Prefers short pull requests ${locale}`;
    await section.getByTestId("agent-memory-input").fill(text);
    await section.getByTestId("agent-memory-submit").click();
    const note = section
      .getByTestId("agent-memory-note")
      .filter({ hasText: text });
    await expect(note).toHaveAttribute("data-status", "proposed");
    await expect(note.getByTestId("agent-memory-approve")).toHaveCount(0);
    await expect(memberPage.getByTestId("memory-proposals")).toHaveCount(0);

    // The agent does not see a proposal.
    expect(await memoryTool(token.token)).toEqual([]);

    // The organization's admin approves; the agent now reads the note.
    await page.goto(`/agents/${agent.id}`);
    await expect(page.getByTestId("memory-proposals")).toBeVisible();
    const adminNote = page
      .getByTestId("agent-memory")
      .getByTestId("agent-memory-note")
      .filter({ hasText: text });
    await adminNote.getByTestId("agent-memory-approve").click();
    await expect(adminNote).toHaveAttribute("data-status", "approved");
    await expect
      .poll(async () =>
        (await memoryTool(token.token)).map((item) => item.body),
      )
      .toEqual([text]);

    // The member's page follows through realtime.
    await expect(note).toHaveAttribute("data-status", "approved");
  } finally {
    await page.request.delete(`/api/agent-tokens/${token.id}`);
    await other.close();
  }
});
