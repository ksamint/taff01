import { expect, test } from "@playwright/test";
import {
  agentOperationsSchema,
  taskExecutionPolicySchema,
  taskSchema,
} from "../packages/schemas/src/index";
import { freshAccount, messages, type TestLocale } from "./support/account";
import { verifyTestEmail } from "./support/email-verification";

test("a task owner previews a restricted executor draft and must reselect after a policy change", async ({
  page,
}, info) => {
  test.setTimeout(120000);
  const locale = info.project.name as TestLocale;
  const m = messages[locale];
  const account = await freshAccount(page, locale);
  await verifyTestEmail(page, account.user.id);
  const workspace = account.workspaces[0]!;
  const workspaceId = workspace.id;
  const endpoint = "/api/agent-operations";
  const operations = agentOperationsSchema.parse(
    await (
      await page.request.get(`${endpoint}?workspaceId=${workspaceId}`)
    ).json(),
  );
  const agentId = operations.agents[0]!.id;
  const executors = ["one", "two"].map((id) => ({
    id,
    name: `Executor ${id}`,
    enabled: true,
    kind: "external",
  }));
  const savePolicy = async (version: number, secondName = "Executor two") => {
    const reply = await page.request.put(endpoint, {
      data: {
        workspaceId,
        version,
        registryVersion: operations.registryVersion,
        policy: {
          ...operations.policy,
          hold: false,
          budgetMicros: 100,
          executors: [executors[0], { ...executors[1], name: secondName }],
          definitions: [
            {
              agentId,
              providerId: null,
              instructions: "Review the example.",
              tools: [],
              trigger: "manual",
              condition: "",
              budgetMicros: 100,
              executorIds: ["one", "two"],
            },
          ],
        },
      },
    });
    expect(reply.status()).toBe(200);
    return agentOperationsSchema.parse(await reply.json());
  };
  const policy = await savePolicy(operations.version);
  const created = await page.request.post("/api/tasks", {
    data: {
      workspaceId,
      ownerId: workspace.memberId,
      workerId: agentId,
      title: "Executor draft sample",
    },
  });
  expect(created.status()).toBe(201);
  const task = taskSchema.parse(await created.json());
  const path = `/api/tasks/${task.id}/execution-policy`;
  const read = async () => {
    const response = await page.request.get(path);
    expect(response.status()).toBe(200);
    return taskExecutionPolicySchema.parse(await response.json());
  };
  const before = await read();
  expect(before).toMatchObject({
    previewOnly: true,
    version: 0,
    restricted: false,
    executorIds: ["one", "two"],
  });
  await page.goto(`/tasks/${task.id}`);
  const open = () =>
    page.getByText(m.taskExecution.title, { exact: true }).click();
  await open();
  await expect(page.getByText(m.taskExecution.preview)).toBeVisible();
  const first = page.getByRole("checkbox", { name: /Executor one/ });
  const second = page.getByRole("checkbox", { name: /Executor two/ });
  const save = page.getByRole("button", {
    name: m.taskExecution.save,
    exact: true,
  });
  await expect(first).toBeChecked();
  // The independent access and assignment reads must leave one copy of
  // each sibling panel after the task owner's policy becomes available.
  await expect(
    page.getByRole("region", { name: m.taskLinks.title, exact: true }),
  ).toHaveCount(1);
  await expect(
    page.getByRole("button", { name: m.timeTracking.log, exact: true }),
  ).toHaveCount(1);
  await expect(second).toBeChecked();
  await second.uncheck();
  await expect(
    page.getByText(m.agentOperations.restrictedLevel, { exact: true }),
  ).toBeVisible();
  await first.uncheck();
  await expect(save).toBeDisabled();
  await first.check();
  await save.click();
  await expect(page.getByText(m.taskExecution.saved)).toBeVisible();
  expect(await read()).toMatchObject({
    restricted: true,
    version: 1,
    executorIds: ["one"],
  });
  expect(
    taskSchema.parse(
      await (await page.request.get(`/api/tasks/${task.id}`)).json(),
    ),
  ).toEqual(task);
  await savePolicy(policy.version, "Replacement");
  await page.reload();
  await open();
  await expect(page.getByText(m.taskExecution.stale)).toBeVisible();
  await expect(first).not.toBeChecked();
  await expect(save).toBeDisabled();
  expect(await read()).toMatchObject({
    stale: true,
    restricted: true,
    executorIds: [],
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
