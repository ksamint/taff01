import { expect, test } from "@playwright/test";
import {
  issuedWorkspaceInviteSchema,
  meSchema,
  organizationSettingsSchema,
} from "../packages/schemas/src/index";
import { freshAccount, type TestLocale } from "./support/account";
import { verifyTestEmail } from "./support/email-verification";

// Spec docs/spec/workspaces.md WS-TZ: a new organization starts in its
// creator's zone; an admin changes it on Organizations; a member reads it.
test("an admin sets the organization time zone that members read", async ({
  page,
  browser,
}, info) => {
  test.setTimeout(120_000);
  const locale = info.project.name as TestLocale;
  const admin = await freshAccount(page, locale);
  await verifyTestEmail(page, admin.user.id);
  const origin = { Origin: process.env.AUTH_URL! };
  expect(
    (
      await page.request.patch("/api/profile", {
        headers: origin,
        data: { locale, tz: "Asia/Hong_Kong" },
      })
    ).status(),
  ).toBe(200);
  const created = await page.request.post("/api/workspaces", {
    headers: origin,
    data: { name: `Zone ${locale} ${Date.now()}` },
  });
  expect(created.status()).toBeLessThan(300);
  const { id: workspaceId } = (await created.json()) as { id: string };
  const settings = async () =>
    organizationSettingsSchema.parse(
      await (
        await page.request.get(`/api/organization-settings/${workspaceId}`)
      ).json(),
    ).timeZone;
  // WS-TZ.2: the creator's zone, not UTC.
  expect(await settings()).toBe("Asia/Hong_Kong");

  await page.goto("/orgs");
  await page.getByTestId(`workspace-${workspaceId}`).click();
  const select = page.getByTestId("organization-time-zone-select");
  await expect(select).toHaveValue("Asia/Hong_Kong");
  const saved = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname ===
        `/api/organization-settings/${workspaceId}` &&
      response.request().method() === "PATCH",
  );
  await select.selectOption("Europe/London");
  expect((await saved).status()).toBe(200);
  await expect(select).toHaveValue("Europe/London");
  expect(await settings()).toBe("Europe/London");
  await page.reload();
  await expect(page.getByTestId("organization-time-zone-select")).toHaveValue(
    "Europe/London",
  );

  // A member reads the zone and gets no control to change it.
  const other = await browser.newContext({
    baseURL: process.env.AUTH_URL,
    locale: locale === "en" ? "en-US" : locale,
  });
  try {
    const memberPage = await other.newPage();
    const email = `zone-${crypto.randomUUID()}@example.test`;
    expect(
      (
        await memberPage.request.post("/api/auth/sign-up/email", {
          headers: origin,
          data: {
            name: "Zone member",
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
        await page.request.post(`/api/workspaces/${workspaceId}/invites`, {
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
    await memberPage.getByTestId(`workspace-${workspaceId}`).click();
    await expect(
      memberPage.getByTestId("organization-time-zone-value"),
    ).toHaveText("Europe/London");
    await expect(
      memberPage.getByTestId("organization-time-zone-select"),
    ).toHaveCount(0);
    // WS-TZ.4: the API refuses the member's write too.
    const refused = await memberPage.request.patch(
      `/api/organization-settings/${workspaceId}`,
      { headers: origin, data: { timeZone: "Asia/Tokyo" } },
    );
    expect(refused.status()).toBe(403);
  } finally {
    await other.close();
  }
});
