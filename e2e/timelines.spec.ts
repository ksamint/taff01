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

// Spec docs/spec/planning-time.md PT-2 (plan 0005 T2): one read-only timeline
// over a team's projects or the projects a reader chooses, opened from
// Organizations, and the same view for an agent through the Rust MCP front.
async function timelinesTool(token: string, teamId: string) {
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
      params: { name: "timelines.read", arguments: { teamId } },
    }),
  });
  expect(response.status).toBe(200);
  const body = await response.json();
  if (!body.result?.structuredContent)
    throw new Error(`timelines.read: ${JSON.stringify(body)}`);
  return body.result.structuredContent.result as {
    scope: { kind: string; name: string | null };
    projects: { name: string; items: { title: string }[] }[];
  };
}

test("one timeline shows a team's projects or chosen projects on one axis", async ({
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
  const project = async (name: string) =>
    projectSchema.parse(
      await (
        await page.request.post(`/api/projects?workspaceId=${workspace.id}`, {
          data: { name },
        })
      ).json(),
    );
  const planned = async (
    projectId: string,
    title: string,
    startDate: string,
  ) => {
    const created = await page.request.post("/api/tasks", {
      data: {
        workspaceId: workspace.id,
        ownerId: workspace.memberId,
        projectId,
        title,
      },
    });
    expect(created.status()).toBe(201);
    const task = taskSchema.parse(await created.json());
    expect(
      (
        await page.request.patch(`/api/tasks/${task.id}/plan`, {
          data: { startDate, durationDays: 4 },
        })
      ).status(),
    ).toBe(200);
  };
  const atlas = await project(`Atlas ${locale} ${stamp}`);
  const beacon = await project(`Beacon ${locale} ${stamp}`);
  await planned(atlas.id, `Survey ${locale}`, "2027-04-05");
  await planned(beacon.id, `Pilot ${locale}`, "2027-05-10");
  const created = await page.request.post("/api/teams", {
    data: { workspaceId: workspace.id, name: `Delivery ${locale} ${stamp}` },
  });
  expect(created.status()).toBe(201);
  const team = teamSchema.parse(await created.json());
  for (const linked of [atlas, beacon])
    expect(
      (
        await page.request.put(`/api/teams/${team.id}/projects/${linked.id}`)
      ).status(),
    ).toBe(200);
  const issued = await page.request.post("/api/agent-tokens", {
    data: {
      workspaceId: workspace.id,
      memberId: agent.id,
      name: `Timelines ${crypto.randomUUID()}`,
      scopes: ["tasks:read"],
    },
  });
  expect(issued.status()).toBe(201);
  const token = issuedAgentTokenSchema.parse(await issued.json());
  try {
    // From Organizations, the team's timeline opens with both projects.
    await page.goto("/orgs");
    await page.getByTestId("open-timelines").click();
    await expect(page).toHaveURL(/\/orgs\/timelines$/);
    const blocks = page.getByTestId("timelines-project-rows");
    await expect(blocks).toHaveCount(2);
    await expect(blocks.nth(0)).toContainText(atlas.name);
    await expect(blocks.nth(0)).toContainText(`Survey ${locale}`);
    await expect(blocks.nth(1)).toContainText(`Pilot ${locale}`);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);

    // Chosen projects: none at first, then only the one ticked.
    await page.getByTestId("timelines-scope").selectOption("projects");
    await expect(page.getByTestId("timelines-none")).toBeVisible();
    await page
      .getByTestId("timelines-projects")
      .getByLabel(beacon.name)
      .check();
    await expect(blocks).toHaveCount(1);
    await expect(blocks.first()).toContainText(beacon.name);
    await blocks.first().getByTestId("timelines-open-project").click();
    await expect(page).toHaveURL(new RegExp(`/projects/${beacon.id}`));

    // The agent reads the team's timeline.
    await expect
      .poll(async () => {
        const read = await timelinesTool(token.token, team.id);
        return {
          kind: read.scope.kind,
          projects: read.projects.map((item) => item.name),
          bars: read.projects.map((item) => item.items.length),
        };
      })
      .toEqual({
        kind: "team",
        projects: [atlas.name, beacon.name],
        bars: [1, 1],
      });
  } finally {
    await page.request.delete(`/api/agent-tokens/${token.id}`);
  }
});
