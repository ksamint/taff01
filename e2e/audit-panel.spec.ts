import { expect, type Page, test } from "@playwright/test";
import { setLocalTestSystemAdmin } from "../packages/core/src/testing/system-admin";
import { meSchema } from "../packages/schemas/src/index";
import { freshAccount, type TestLocale } from "./support/account";

// Spec docs/spec/architecture-tooling.md TT-9.12: audit mode opens only on a
// system administrator's command.
const shortcut = (page: Page) => page.keyboard.press("Control+Shift+A");
async function searchCommand(page: Page) {
  await page.keyboard.press("Control+K");
  await page.getByTestId("search-input").fill("audit");
}

test("audit mode opens only on a system administrator's command", async ({
  page,
}, info) => {
  test.setTimeout(90_000);
  const me = await freshAccount(page, info.project.name as TestLocale);

  // A member: no listener, no tab, no shortcut, no command, and no map.
  await expect(page.locator("body[data-audit-mode]")).toHaveCount(0);
  await shortcut(page);
  await expect(page.getByTestId("audit-panel")).toHaveCount(0);
  await expect(page.getByTestId("audit-folded")).toHaveCount(0);
  await searchCommand(page);
  await expect(page.getByTestId("search-command-audit")).toHaveCount(0);
  await page.keyboard.press("Escape");
  const denied = await page.request.get("/admin/audit-map");
  expect(denied.status()).toBe(404);
  expect(denied.headers()["content-type"] ?? "").not.toContain("json");
  expect(await denied.text()).not.toContain('"counts"');

  await setLocalTestSystemAdmin(process.env.DATABASE_URL!, me.user.id, true);
  try {
    await expect
      .poll(
        async () =>
          meSchema.parse(await (await page.request.get("/api/me")).json()).user
            .systemAdmin,
      )
      .toBe(true);
    await page.reload();
    await expect(page.getByTestId("today-heading")).toBeVisible();
    // The admin-only panel code has loaded and listens for the command.
    await expect(page.locator("body[data-audit-mode]")).toHaveCount(1);
    const map = await page.request.get("/admin/audit-map");
    expect(map.status()).toBe(200);
    expect(map.headers()["cache-control"]).toBe("private, no-store");

    // Off until commanded, even for an administrator.
    await expect(page.getByTestId("audit-panel")).toHaveCount(0);
    await expect(page.getByTestId("audit-folded")).toHaveCount(0);

    await shortcut(page);
    const panel = page.getByTestId("audit-panel");
    await expect(panel).toBeVisible();
    await expect(panel).toContainText("/");
    await page.getByTestId("audit-fold").click();
    await expect(panel).toHaveCount(0);
    await page.getByTestId("audit-unfold").click();
    await expect(panel).toBeVisible();
    await page.getByTestId("audit-close").click();
    await expect(panel).toHaveCount(0);
    await expect(page.getByTestId("audit-folded")).toHaveCount(0);

    await searchCommand(page);
    await page.getByTestId("search-command-audit").click();
    await expect(panel).toBeVisible();
    await page.goto("/projects");
    await expect(page.locator("body[data-audit-mode]")).toHaveCount(1);
    await expect(panel).toBeVisible();
    await expect(panel).toContainText("/projects");
    await shortcut(page);
    await expect(panel).toHaveCount(0);
  } finally {
    await setLocalTestSystemAdmin(process.env.DATABASE_URL!, me.user.id, false);
  }
});
