import { expect, test } from "@playwright/test";
import {
  issuedAgentTokenSchema,
  memberListSchema,
  projectSchema,
  taskSchema,
} from "../packages/schemas/src/index";
import { freshAccount, type TestLocale } from "./support/account";
import { verifyTestEmail } from "./support/email-verification";

// Spec docs/spec/workflow.md WF-2 (plan 0005 E2): an admin names states
// inside two statuses of a project, reorders them, the task's owner gives the
// task one in task detail, and the agent reads the project's states through
// the Rust MCP front.
async function projectStatesTool(token: string, projectId: string) {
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
      params: { name: "projects.states.list", arguments: { projectId } },
    }),
  });
  expect(response.status).toBe(200);
  const body = await response.json();
  if (!body.result?.structuredContent)
    throw new Error(`projects.states.list: ${JSON.stringify(body)}`);
  return body.result.structuredContent.result as {
    name: string;
    category: string;
  }[];
}

test("an admin names states that a task takes and agents read", async ({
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
        data: { name: `States project ${locale} ${Date.now()}` },
      })
    ).json(),
  );
  const created = await page.request.post("/api/tasks", {
    data: {
      workspaceId: workspace.id,
      ownerId: workspace.memberId,
      projectId: project.id,
      title: `States task ${locale}`,
    },
  });
  expect(created.status()).toBe(201);
  const task = taskSchema.parse(await created.json());
  const issued = await page.request.post("/api/agent-tokens", {
    data: {
      workspaceId: workspace.id,
      memberId: agent.id,
      name: `States ${crypto.randomUUID()}`,
      scopes: ["tasks:read"],
    },
  });
  expect(issued.status()).toBe(201);
  const token = issuedAgentTokenSchema.parse(await issued.json());
  try {
    // The admin names two to-do states and one in-progress state.
    await page.goto("/orgs");
    await page.getByTestId("open-states").click();
    await expect(page).toHaveURL(/\/orgs\/states$/);
    await page
      .getByTestId("states-scope")
      .selectOption(`project:${project.id}`);
    await expect(page.getByTestId("states-manage")).toBeVisible();
    const todo = page.getByTestId("states-column-todo");
    for (const name of ["Waiting on client", "Ready"]) {
      await todo.getByTestId("state-new-name").fill(name);
      await todo.getByTestId("state-add").click();
      await expect(todo.getByTestId("state-name").last()).toHaveValue(name);
    }
    const doing = page.getByTestId("states-column-in_progress");
    await doing.getByTestId("state-new-name").fill("Building");
    await doing.getByTestId("state-add").click();
    await expect(doing.getByTestId("state-name")).toHaveValue("Building");

    // "Ready" moves to the top of its status.
    await todo.getByTestId("state-up").nth(1).click();
    await expect(todo.getByTestId("state-name").first()).toHaveValue("Ready");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);

    // The task's owner picks a state of the task's own status only.
    await page.goto(`/tasks/${task.id}`);
    const picker = page.getByTestId("task-state-select");
    await expect(picker.locator("option")).toHaveText([
      /.+/,
      "Ready",
      "Waiting on client",
    ]);
    await picker.selectOption({ label: "Waiting on client" });
    await expect
      .poll(async () => {
        const state = await (
          await page.request.get(`/api/workflow-states/tasks/${task.id}`)
        ).json();
        return state.stateId !== null;
      })
      .toBe(true);
    await page.reload();
    await expect(
      page.getByTestId("task-state-select").locator("option:checked"),
    ).toHaveText("Waiting on client");

    // The agent reads the project's states in order.
    await expect
      .poll(async () =>
        (await projectStatesTool(token.token, project.id)).map(
          (state) => `${state.category}:${state.name}`,
        ),
      )
      .toEqual([
        "todo:Ready",
        "todo:Waiting on client",
        "in_progress:Building",
      ]);
  } finally {
    await page.request.delete(`/api/agent-tokens/${token.id}`);
  }
});
