import { expect, test } from "@playwright/test";
import { agentOperationsSchema } from "../packages/schemas/src/index";
import { freshAccount, messages, type TestLocale } from "./support/account";
import { verifyTestEmail } from "./support/email-verification";

test("an administrator saves an executor policy and previews a restricted assignment", async ({
  page,
}, info) => {
  test.setTimeout(120_000);
  const locale = info.project.name as TestLocale;
  const m = messages[locale];
  const admin = await freshAccount(page, locale);
  await verifyTestEmail(page, admin.user.id);
  const workspace = admin.workspaces[0]!;
  const read = async () =>
    agentOperationsSchema.parse(
      await (
        await page.request.get(
          `/api/agent-operations?workspaceId=${workspace.id}`,
        )
      ).json(),
    );
  const before = await read();
  await page.goto("/orgs");
  await page.getByTestId("open-agent-operations").click();
  const view = page.getByTestId("agent-operations");
  await expect(view.getByRole("heading", { level: 1 })).toHaveText(
    m.agentOperations.title,
  );
  const hold = view.getByTestId("operations-hold");
  await expect(hold).toBeChecked();
  await hold.click();
  await view.getByTestId("operations-budget").fill("2.50");
  await view.getByTestId("operations-nav-executors").click();
  await view.getByTestId("operations-add-executor").click();
  await view.getByTestId("operations-worker-name").fill("Test worker");
  await view.getByTestId("operations-executor-enabled").click();
  await view.getByTestId("operations-nav-definitions").click();
  await view.getByTestId("operations-define").click();
  const save = view.getByTestId("operations-save");
  await expect(save).toBeDisabled();
  await view
    .getByTestId("operations-instructions")
    .fill("Prepare a monthly report.");
  await view.getByTestId("operations-select-executor").check();
  await save.click();
  await expect(
    view.getByText(m.agentOperations.saved, { exact: true }),
  ).toBeVisible();
  const saved = await read();
  expect(saved.version).toBe(before.version + 1);
  expect(saved.policy).toMatchObject({
    hold: false,
    budgetMicros: 2500000,
    definitions: [
      { instructions: "Prepare a monthly report.", trigger: "manual" },
    ],
  });
  await page.reload();
  await view.getByTestId("operations-nav-preview").click();
  await view.getByTestId("operations-pin").check();
  await view.getByTestId("operations-preview").click();
  const preview = view.getByTestId("operations-result");
  await expect(preview).toContainText(m.agentOperations.restrictedLevel);
  await expect(preview).toContainText(m.agentOperations.ready);
  await expect(preview).toContainText("Test worker");
  await view.getByTestId("operations-event").selectOption("assignment");
  await view.getByTestId("operations-preview").click();
  await expect(preview).toContainText(m.agentOperations.eventMismatch);
  await expect(preview).not.toContainText("Test worker");
  expect(await read()).toEqual(saved);
  await view.getByTestId("operations-nav-definitions").click();
  const instructions = view.getByTestId("operations-instructions");
  await instructions.fill("Revised report.");
  await save.click();
  await view.getByText(m.agentOperations.history, { exact: true }).click();
  await view.getByTestId("operations-restore-text").click();
  await expect(instructions).toHaveValue("Prepare a monthly report.");
  expect((await read()).policy.definitions[0]?.instructions).toBe(
    "Revised report.",
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("a synthetic rehearsal preserves human approval across takeover and handoff", async ({
  page,
}, info) => {
  test.setTimeout(120_000);
  const locale = info.project.name as TestLocale;
  const m = messages[locale];
  const admin = await freshAccount(page, locale);
  await verifyTestEmail(page, admin.user.id);
  await page.goto("/orgs/agent-operations");
  const view = page.getByTestId("agent-operations");
  await view.getByTestId("operations-nav-rehearse").click();
  const step = async (
    command: keyof typeof m.agentOperations.rehearsal.actions,
  ) => {
    await view
      .getByRole("button", {
        name: m.agentOperations.rehearsal.actions[command],
        exact: true,
      })
      .click();
  };
  const status = view.getByTestId("rehearsal-status");
  await step("start");
  await expect(status).toContainText(m.agentOperations.rehearsal.states.queued);
  await step("claim");
  await step("reserve");
  await step("settle");
  await step("disconnect");
  await expect(view.getByTestId("rehearsal-executor")).toContainText(
    m.agentOperations.managed,
  );
  await step("submit");
  await expect(status).toContainText(
    m.agentOperations.rehearsal.states.needsReview,
  );
  await step("approve");
  await expect(status).toContainText(
    m.agentOperations.rehearsal.states.reportQueued,
  );
  await step("approveMemory");
  await step("finish");
  await expect(status).toContainText(
    m.agentOperations.rehearsal.states.reportReview,
  );
  await step("acceptReport");
  await expect(status).toContainText(
    m.agentOperations.rehearsal.states.completed,
  );

  await step("start");
  await step("claim");
  await step("reserve");
  await step("disconnect");
  await expect(status).toContainText(
    m.agentOperations.rehearsal.states.reconcile,
  );
  await page.reload();
  await view.getByTestId("operations-nav-rehearse").click();
  await expect(status).toContainText(
    m.agentOperations.rehearsal.states.reconcile,
  );
  await expect(
    view.getByRole("button", {
      name: m.agentOperations.rehearsal.actions.resume,
      exact: true,
    }),
  ).toHaveCount(0);
  await step("reconcile");
  await expect(status).toContainText(m.agentOperations.rehearsal.states.paused);
  await step("resume");
  await expect(status).toContainText(m.agentOperations.rehearsal.states.queued);
  await step("cancel");
  await expect(status).toContainText(
    m.agentOperations.rehearsal.states.cancelled,
  );
});
