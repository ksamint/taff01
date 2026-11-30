import { expect, test } from "@playwright/test";
import { memberListSchema, projectSchema } from "../packages/schemas/src/index";
import { freshAccount, type TestLocale } from "./support/account";

// Spec docs/spec/projects.md PR-DB (plan 0006 G5).
test("a person builds a dashboard over chosen projects and reads it", async ({
  page,
}, info) => {
  test.setTimeout(90_000);
  const locale = info.project.name as TestLocale;
  const admin = await freshAccount(page, locale);
  const workspace = admin.workspaces[0]!;
  const me = memberListSchema
    .parse(
      await (
        await page.request.get(`/api/members?workspaceId=${workspace.id}`)
      ).json(),
    )
    .find((member) => member.userId === admin.user.id)!;
  const name = `Board ${locale} ${Date.now()}`;
  const project = projectSchema.parse(
    await (
      await page.request.post(`/api/projects?workspaceId=${workspace.id}`, {
        data: { name },
      })
    ).json(),
  );
  for (const title of ["First", "Second"])
    expect(
      (
        await page.request.post(`/api/tasks?workspaceId=${workspace.id}`, {
          data: {
            workspaceId: workspace.id,
            ownerId: me.id,
            projectId: project.id,
            title,
          },
        })
      ).status(),
    ).toBe(201);

  await page.goto("/dashboards");
  await page.getByTestId("dashboard-new").click();
  const editor = page.getByTestId("dashboard-editor");
  await editor.getByTestId("dashboard-name").fill(`Delivery ${locale}`);
  await editor.getByTestId("dashboard-widget-milestones").check();
  await editor.getByRole("checkbox", { name, exact: true }).check();
  await editor.getByTestId("dashboard-save").click();

  const body = page.getByTestId("dashboard-body");
  const row = body.getByTestId("dashboard-row");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText(name);
  await expect(body.getByTestId("dashboard-total-todo")).toContainText("2");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);

  // A new task on the chosen project reaches the open dashboard.
  expect(
    (
      await page.request.post(`/api/tasks?workspaceId=${workspace.id}`, {
        data: {
          workspaceId: workspace.id,
          ownerId: me.id,
          projectId: project.id,
          title: "Third",
        },
      })
    ).status(),
  ).toBe(201);
  await expect(body.getByTestId("dashboard-total-todo")).toContainText("3");
});
