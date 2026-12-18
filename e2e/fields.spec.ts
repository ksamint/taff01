import { expect, test } from "@playwright/test";
import {
  issuedAgentTokenSchema,
  memberListSchema,
  projectSchema,
  taskSchema,
} from "../packages/schemas/src/index";
import { freshAccount, type TestLocale } from "./support/account";
import { verifyTestEmail } from "./support/email-verification";

// Spec docs/spec/work-structure.md WS-8 (plan 0005 W6): an admin defines a
// choice field for tasks and a text field for projects, fills them in on the
// task and on the project, archives a choice, and the agent reads the
// project's fields through the Rust MCP front.
async function projectFieldsTool(token: string, projectId: string) {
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
      params: { name: "projects.fields.list", arguments: { projectId } },
    }),
  });
  expect(response.status).toBe(200);
  const body = await response.json();
  if (!body.result?.structuredContent)
    throw new Error(`projects.fields.list: ${JSON.stringify(body)}`);
  return body.result.structuredContent.result as {
    definitions: { name: string }[];
    values: { value: unknown }[];
  };
}

test("an admin defines fields that task and project pages fill in and agents read", async ({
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
        data: { name: `Fields project ${locale} ${Date.now()}` },
      })
    ).json(),
  );
  const created = await page.request.post("/api/tasks", {
    data: {
      workspaceId: workspace.id,
      ownerId: workspace.memberId,
      projectId: project.id,
      title: `Fields task ${locale}`,
    },
  });
  expect(created.status()).toBe(201);
  const task = taskSchema.parse(await created.json());
  const issued = await page.request.post("/api/agent-tokens", {
    data: {
      workspaceId: workspace.id,
      memberId: agent.id,
      name: `Fields ${crypto.randomUUID()}`,
      scopes: ["tasks:read"],
    },
  });
  expect(issued.status()).toBe(201);
  const token = issuedAgentTokenSchema.parse(await issued.json());
  try {
    // The admin defines a choice field for tasks and a text field for projects.
    await page.goto("/orgs");
    await page.getByTestId("open-fields").click();
    await expect(page).toHaveURL(/\/orgs\/fields$/);
    await expect(page.getByTestId("fields-empty")).toBeVisible();
    await page.getByTestId("field-new").click();
    await page.getByTestId("field-name").fill("Size");
    await page.getByTestId("field-type").selectOption("choice");
    for (const label of ["Small", "Large"]) {
      await page.getByTestId("field-choice-new").fill(label);
      await page.getByTestId("field-choice-add").click();
    }
    await page.getByTestId("field-save").click();
    const detail = page.getByTestId("field-detail");
    await expect(detail.getByTestId("field-rename")).toHaveValue("Size");
    await page.getByTestId("field-new").click();
    await page.getByTestId("field-name").fill("Region");
    await page.getByTestId("field-target").selectOption("project");
    await page.getByTestId("field-save").click();
    await expect(detail.getByTestId("field-rename")).toHaveValue("Region");
    await expect(page.getByTestId("field-row")).toHaveCount(2);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);

    // The task's owner chooses a size on the task.
    await page.goto(`/tasks/${task.id}`);
    const taskFields = page.getByTestId("field-values-task");
    await expect(taskFields).toBeVisible();
    await taskFields
      .getByTestId("field-input")
      .selectOption({ label: "Large" });
    await expect
      .poll(async () => {
        const fields = await (
          await page.request.get(`/api/fields/values?taskId=${task.id}`)
        ).json();
        return fields.values.length;
      })
      .toBe(1);
    await page.reload();
    await expect(
      page.getByTestId("field-values-task").getByTestId("field-input"),
    ).toHaveValue(/.+/);

    // An admin fills in the project's region on the project timeline.
    await page.goto(`/projects/${project.id}?view=timeline`);
    const projectFields = page.getByTestId("field-values-project");
    await projectFields.getByTestId("field-input").fill("Asia Pacific");
    await projectFields.getByTestId("field-input").press("Enter");

    // The agent reads the project's field and value.
    await expect
      .poll(async () => {
        const fields = await projectFieldsTool(token.token, project.id);
        return {
          names: fields.definitions.map((item) => item.name),
          values: fields.values.map((item) => item.value),
        };
      })
      .toEqual({ names: ["Region"], values: ["Asia Pacific"] });

    // Archiving the chosen size keeps it on the task, shown as chosen.
    await page.goto("/orgs/fields");
    await page.getByTestId("field-row").filter({ hasText: "Size" }).click();
    await detail
      .getByTestId("field-choices")
      .getByRole("checkbox")
      .nth(1)
      .check();
    await detail.getByTestId("field-edit-save").click();
    await expect(
      detail.getByTestId("field-choices").getByRole("checkbox").nth(1),
    ).toBeChecked();
    await page.goto(`/tasks/${task.id}`);
    await expect(
      page
        .getByTestId("field-values-task")
        .getByTestId("field-input")
        .locator("option:checked"),
    ).toHaveText("Large");
  } finally {
    await page.request.delete(`/api/agent-tokens/${token.id}`);
  }
});
