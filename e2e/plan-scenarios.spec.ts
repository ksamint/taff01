import { expect, test } from "@playwright/test";
import {
  projectScenariosSchema,
  projectSchema,
  taskSchema,
} from "../packages/schemas/src/index";
import { freshAccount, type TestLocale } from "./support/account";
import { verifyTestEmail } from "./support/email-verification";

test("compare task dates and dependencies without changing the live plan", async ({
  page,
}, info) => {
  test.setTimeout(150_000);
  const locale = info.project.name as TestLocale;
  const admin = await freshAccount(page, locale);
  await verifyTestEmail(page, admin.user.id);
  const workspace = admin.workspaces[0]!;
  const project = projectSchema.parse(
    await (
      await page.request.post(`/api/projects?workspaceId=${workspace.id}`, {
        data: { name: `Scenario project ${locale} ${Date.now()}` },
      })
    ).json(),
  );
  const task = async (title: string) => {
    const created = await page.request.post("/api/tasks", {
      data: {
        workspaceId: workspace.id,
        ownerId: workspace.memberId,
        projectId: project.id,
        title,
      },
    });
    expect(created.status()).toBe(201);
    return taskSchema.parse(await created.json());
  };
  const plan = async (taskId: string, startDate: string, version?: number) =>
    expect(
      (
        await page.request.patch(`/api/tasks/${taskId}/plan`, {
          data: { version, startDate, durationDays: 3 },
        })
      ).status(),
    ).toBe(200);
  const design = await task(`Design ${locale}`);
  const build = await task(`Build ${locale}`);
  await plan(design.id, "2027-03-01");
  await plan(build.id, "2027-03-01");
  const snapshot = async () =>
    projectScenariosSchema.parse(
      await (
        await page.request.get(`/api/scenarios?projectId=${project.id}`)
      ).json(),
    );
  const before = await snapshot();
  await page.goto(`/projects/${project.id}?view=timeline`);
  const panel = page.getByTestId("plan-scenarios");
  await panel.getByTestId("scenario-new").click();
  await panel.getByTestId("scenario-name").fill("Design first");
  await panel.getByTestId("scenario-task").selectOption(design.id);
  await panel.getByTestId("scenario-start").fill("2027-03-02");
  await panel.getByTestId("scenario-days").fill("4");
  await panel.getByTestId("scenario-add").click();
  await panel.getByTestId("scenario-kind").selectOption("dependency");
  await panel.getByTestId("scenario-to").selectOption(build.id);
  await panel.getByTestId("scenario-add").click();
  await panel.getByTestId("scenario-save").click();
  const table = panel.getByTestId("scenario-comparison");
  await expect(table).toBeVisible();
  await expect(
    table.locator("tbody tr").nth(1).locator("td").last(),
  ).toHaveText(`${design.title} → ${build.title}`);
  await panel.getByTestId("scenario-edit").click();
  await panel.getByTestId("scenario-name").fill("Alternative");
  await panel.getByTestId("scenario-save").click();
  await expect(table).toBeVisible();
  await page.reload();
  await expect(table).toBeVisible();
  const after = await snapshot();
  expect(after.scenarios).toMatchObject([{ name: "Alternative", version: 2 }]);
  expect(after.tasks).toEqual(before.tasks);
  expect(after.links).toEqual(before.links);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
