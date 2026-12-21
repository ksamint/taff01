import { expect, test } from "@playwright/test";
import {
  capacityViewSchema,
  projectSchema,
  taskSchema,
} from "../packages/schemas/src/index";
import { freshAccount, type TestLocale } from "./support/account";
import { verifyTestEmail } from "./support/email-verification";

// Spec docs/spec/planning-time.md PT-6 (plan 0005 T6): an admin opens
// Capacity under Organizations, records a person's hours for a week and
// reads them beside the task-days of that person's planned work and the
// hours they logged, each in its own unit.
function addDays(day: string, days: number) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

test("an admin records weekly hours beside planned and logged work", async ({
  page,
}, info) => {
  test.setTimeout(120_000);
  const locale = info.project.name as TestLocale;
  const admin = await freshAccount(page, locale);
  await verifyTestEmail(page, admin.user.id);
  const workspace = admin.workspaces[0]!;
  const before = capacityViewSchema.parse(
    await (
      await page.request.get(`/api/capacity?workspaceId=${workspace.id}`)
    ).json(),
  );
  const [thisWeek, nextWeek] = before.weeks;
  if (!thisWeek || !nextWeek) throw new Error("Six weeks are expected");
  const project = projectSchema.parse(
    await (
      await page.request.post(`/api/projects?workspaceId=${workspace.id}`, {
        data: { name: `Capacity project ${locale} ${Date.now()}` },
      })
    ).json(),
  );
  const created = await page.request.post("/api/tasks", {
    data: {
      workspaceId: workspace.id,
      ownerId: workspace.memberId,
      projectId: project.id,
      title: `Planned work ${locale}`,
    },
  });
  expect(created.status()).toBe(201);
  const task = taskSchema.parse(await created.json());
  // Tuesday to Thursday of next week: three task-days.
  expect(
    (
      await page.request.patch(`/api/tasks/${task.id}/plan`, {
        data: { startDate: addDays(nextWeek, 1), durationDays: 3 },
      })
    ).status(),
  ).toBe(200);
  const logged = await page.request.post("/api/time-entries", {
    data: { taskId: task.id, minutes: 90, day: before.today, note: "" },
  });
  expect(logged.status()).toBe(201);

  await page.goto("/orgs");
  await page.getByTestId("open-capacity").click();
  await expect(page).toHaveURL(/\/orgs\/capacity$/);
  await expect(page.getByTestId("capacity-units")).toBeVisible();
  const row = page.getByTestId("capacity-person");
  await expect(row).toHaveCount(1);
  const cell = (week: string) =>
    row.locator(`[data-testid="capacity-cell"][data-week="${week}"]`);
  await expect(cell(thisWeek).getByTestId("capacity-logged")).toContainText(
    "1.5",
  );
  await expect(cell(nextWeek).getByTestId("capacity-planned")).toContainText(
    "3",
  );
  await expect(cell(nextWeek).getByTestId("capacity-logged")).toContainText(
    "0",
  );

  // The admin records 0.29 hours for next week; it survives a reload.
  await cell(nextWeek).getByTestId("capacity-hours").fill("0.291");
  await expect(cell(nextWeek).getByTestId("capacity-save")).toBeDisabled();
  await cell(nextWeek).getByTestId("capacity-hours").fill("0.29");
  await cell(nextWeek).getByTestId("capacity-save").click();
  await expect(cell(nextWeek).getByTestId("capacity-save")).toHaveCount(0);
  await page.reload();
  await expect(cell(nextWeek).getByTestId("capacity-hours")).toHaveValue(
    "0.29",
  );
  const after = capacityViewSchema.parse(
    await (
      await page.request.get(`/api/capacity?workspaceId=${workspace.id}`)
    ).json(),
  );
  expect(after.people).toHaveLength(1);
  expect(after.people[0]?.weeks[1]).toMatchObject({
    weekStart: nextWeek,
    availableHours: 0.29,
    version: 1,
    plannedDays: 3,
    plannedTasks: 1,
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);

  // Later shows the six weeks after these; This week comes back.
  await page.getByTestId("capacity-later").click();
  await expect(row.locator("[data-week]").first()).toHaveAttribute(
    "data-week",
    addDays(thisWeek, 42),
  );
  await page.getByTestId("capacity-this-week").click();
  await expect(row.locator("[data-week]").first()).toHaveAttribute(
    "data-week",
    thisWeek,
  );
});
