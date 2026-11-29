import { type APIRequestContext, expect, test } from "@playwright/test";
import { connectDatabase } from "../packages/db/src/index";
import { meSchema } from "../packages/schemas/src/base";
import {
  calendarCivilTime,
  calendarWallToInstant,
} from "../packages/schemas/src/calendar";
import { projectSchema } from "../packages/schemas/src/index";
import { messages, type TestLocale } from "./support/account";

test.use({ timezoneId: "Asia/Tokyo" });

// Fulfilled local documents need Chrome's loopback permission before hydration.
test.beforeEach(async ({ context }) => {
  const origin = new URL(process.env.AUTH_URL!);
  if (["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname))
    await context.grantPermissions(["local-network-access"], {
      origin: origin.origin,
    });
});

async function account(
  request: APIRequestContext,
  locale: TestLocale,
  name: string,
  tz = "Asia/Tokyo",
) {
  if (!process.env.DEMO_PASSWORD) throw new Error("DEMO_PASSWORD is required");
  expect(
    (
      await request.post("/api/auth/sign-up/email", {
        headers: { Origin: process.env.AUTH_URL! },
        data: {
          name,
          email: `ssr-${crypto.randomUUID()}@example.test`,
          password: process.env.DEMO_PASSWORD,
        },
      })
    ).status(),
  ).toBe(200);
  expect(
    (await request.patch("/api/profile", { data: { locale, tz } })).status(),
  ).toBe(200);
  return meSchema.parse(await (await request.get("/api/me")).json());
}

test("opening only the Gantt renews an aged browser session", async ({
  page,
}, info) => {
  const databaseUrl = new URL(process.env.DATABASE_URL!);
  const origin = new URL(process.env.AUTH_URL!);
  const loopback = ["localhost", "127.0.0.1", "[::1]"];
  if (
    !loopback.includes(databaseUrl.hostname) ||
    !loopback.includes(origin.hostname)
  ) {
    throw new Error(
      "Session aging requires a local browser stack and database",
    );
  }

  const {
    user,
    workspaces: [workspace],
  } = await account(
    page.request,
    info.project.name as TestLocale,
    "Gantt session renewal",
  );
  const created = await page.request.post(
    `/api/projects?workspaceId=${workspace.id}`,
    { data: { name: "Gantt session renewal" } },
  );
  expect(created.status()).toBe(201);
  const project = projectSchema.parse(await created.json());

  const { client, close } = connectDatabase(databaseUrl.href);
  try {
    const aged = await client<{ expiry: number }[]>`
      update sessions
      set updated_at = updated_at - interval '2 days',
          expires_at = expires_at - interval '2 days'
      where user_id = ${user.id}
      returning extract(epoch from expires_at)::float8 as expiry
    `;
    expect(aged).toHaveLength(1);
    const agedExpiry = aged[0].expiry;
    expect(agedExpiry).toBeGreaterThan(Date.now() / 1000);

    const confirmation = page.waitForResponse(
      (response) => new URL(response.url()).pathname === "/api/me",
    );
    await page.goto(`/projects/${project.id}?view=timeline`, {
      waitUntil: "domcontentloaded",
    });
    const meResponse = await confirmation;
    expect(meResponse.ok()).toBe(true);
    expect(Boolean(await meResponse.headerValue("set-cookie"))).toBe(true);
    await expect(page.getByTestId("timeline-empty")).toBeVisible();
    const [current] = await client<{ expiry: number }[]>`
      select extract(epoch from expires_at)::float8 as expiry
      from sessions where user_id = ${user.id}
    `;
    expect(current.expiry).toBeGreaterThan(agedExpiry);
  } finally {
    await close();
  }
});

// Next dev emits no-store; the production gate separately requires private.
test("production SSR HTML is private on authenticated app routes", async ({
  page,
}, info) => {
  test.skip(
    process.env.SSR_PRODUCTION !== "1",
    "Requires the production Next server",
  );
  await account(
    page.request,
    info.project.name as TestLocale,
    "SSR cache policy",
  );
  for (const route of ["/", "/projects", "/calendar", "/me/mcp"]) {
    const response = await page.request.get(route);
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toContain("text/html");
    expect(response.headers()["cache-control"]).toContain("private");
    expect(response.headers()["cache-control"]).toContain("no-store");
  }
});

test("server account identity stays private and read-only until the browser confirms its current account", async ({
  page,
  browser,
}, info) => {
  const locale = info.project.name as TestLocale;
  const alice = await account(page.request, locale, "SSR Alice", "UTC");
  const workspace = alice.workspaces[0];
  const privateTitle = `SSR private due task ${crypto.randomUUID()}`;
  const scheduleTitle = `SSR private calendar ${crypto.randomUUID()}`;
  const localDate = calendarCivilTime(new Date(), alice.user.tz)
    .toISOString()
    .slice(0, 10);
  for (const [title, fields] of [
    [
      privateTitle,
      { dueAt: calendarWallToInstant(`${localDate}T12:00`, alice.user.tz) },
    ],
    [
      scheduleTitle,
      {
        labels: ["meeting"],
        calendar: {
          startAt: calendarWallToInstant(`${localDate}T12:00`, alice.user.tz),
          endAt: calendarWallToInstant(`${localDate}T13:00`, alice.user.tz),
          timeZone: alice.user.tz,
          rrule: null,
        },
      },
    ],
  ] as const) {
    expect(
      (
        await page.request.post("/api/tasks", {
          data: {
            workspaceId: workspace.id,
            ownerId: workspace.memberId,
            title,
            ...fields,
          },
        })
      ).status(),
    ).toBe(201);
  }
  const aliceCookies = await page.context().cookies();
  const other = await browser.newContext({ baseURL: process.env.AUTH_URL });
  let releaseScripts!: () => void;
  let releaseMe!: () => void;
  const scripts = new Promise<void>((resolve) => {
    releaseScripts = resolve;
  });
  const session = new Promise<void>((resolve) => {
    releaseMe = resolve;
  });
  const profileWrites: string[] = [];
  const protectedReads: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path === "/api/profile" && request.method() === "PATCH")
      profileWrites.push(path);
    if (
      [
        "/api/tasks",
        "/api/members",
        "/api/runs",
        "/api/calendar",
        "/api/projects",
        "/api/inbox",
        "/api/me/notifications",
        "/api/workspace-access",
      ].includes(path) ||
      /^\/api\/workspaces\/[^/]+\/access$/.test(path)
    )
      protectedReads.push(path);
  });
  await page.addInitScript(() => {
    const fetcher = window.fetch;
    window.fetch = (input, options) => {
      const url = input instanceof Request ? input.url : String(input);
      if (new URL(url, window.location.href).pathname === "/api/me")
        document.documentElement.dataset.clientSessionRead = "pending";
      return fetcher(input, options);
    };
  });
  await page.route("**/_next/static/**/*.js", async (route) => {
    await scripts;
    await route.continue();
  });
  await page.route("**/api/me", async (route) => {
    await session;
    await route.continue();
  });
  try {
    const bobLocale: TestLocale = locale === "en" ? "zh-HK" : "en";
    const bob = await account(
      other.request,
      bobLocale,
      "SSR Bob",
      "America/Los_Angeles",
    );
    await page.route(new URL("/", process.env.AUTH_URL).href, async (route) => {
      const response = await route.fetch();
      await page.context().clearCookies();
      await page.context().addCookies(await other.cookies());
      await route.fulfill({ response });
    });
    const response = await page.goto("/", { waitUntil: "commit" });
    expect(response).not.toBeNull();
    const html = await response!.text();
    await expect(
      page.locator('head link[rel="preload"][href="/api/me"]'),
    ).toHaveCount(0);
    expect(response!.headers()["cache-control"]).toContain("no-store");
    expect(html).toContain("SSR Alice");
    expect(html).toContain(privateTitle);
    // The authenticated bootstrap still carries today's calendar read for the
    // calendar route, even though v2 Today no longer draws a schedule.
    expect(html).toContain(scheduleTitle);
    for (const cookie of aliceCookies.filter(({ name }) =>
      name.includes("session_token"),
    ))
      expect(html.includes(cookie.value)).toBe(false);
    await expect(page.locator(".today-avatar-link")).toHaveAttribute(
      "aria-label",
      messages[locale].me.signedInAs.replace("{{name}}", alice.user.name),
    );
    // App scripts are still held: the due list must already be visible from
    // authenticated HTML, rather than hydration or IDB.
    await expect(page.getByTestId("task-card")).toHaveCount(1);
    await expect(page.locator(".today-task-title")).toHaveText(privateTitle);
    await expect(page.locator(".today-task-title")).toBeVisible();
    releaseScripts();
    await expect(page.locator("html")).toHaveAttribute(
      "data-client-session-read",
      "pending",
    );
    await expect(page.locator("main.content")).toHaveAttribute("inert", "");
    await expect(page.getByTestId("open-quick")).toBeDisabled();
    await expect(page.getByTestId("quick-title")).toHaveCount(0);
    await expect(page.getByTestId("quick-create")).toHaveCount(0);
    await page.keyboard.press("Control+k");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(profileWrites).toEqual([]);
    expect(protectedReads).toEqual([]);
    await expect(page.getByTestId("task-card")).toHaveCount(1);
    await expect(page.getByTestId("foreground-notification")).toHaveCount(0);
    releaseMe();
    await expect(page.getByTestId("today-heading")).toHaveText(
      messages[bobLocale].today,
    );
    await expect(page.getByTestId("open-quick")).toBeEnabled();
    await expect(page.getByTestId("task-card")).toHaveCount(0);
    await expect(page.getByText(privateTitle, { exact: true })).toHaveCount(0);
    await expect(page.getByText(scheduleTitle, { exact: true })).toHaveCount(0);
    await expect(page.locator(".today-avatar-link")).toHaveAttribute(
      "aria-label",
      messages[bobLocale].me.signedInAs.replace("{{name}}", bob.user.name),
    );
    const confirmed = meSchema.parse(
      await (await page.request.get("/api/me")).json(),
    );
    expect(confirmed.user).toMatchObject({
      id: bob.user.id,
      locale: bobLocale,
      tz: "America/Los_Angeles",
    });
    expect(profileWrites).toEqual([]);
  } finally {
    releaseScripts();
    releaseMe();
    await other.close();
  }
});

test("matching browser confirmation retains the server task while protected reads reconcile", async ({
  page,
}, info) => {
  const locale = info.project.name as TestLocale;
  const me = await account(page.request, locale, "SSR same account");
  const workspace = me.workspaces[0];
  const title = `SSR retained task ${crypto.randomUUID()}`;
  expect(
    (
      await page.request.post("/api/tasks", {
        data: {
          workspaceId: workspace.id,
          ownerId: workspace.memberId,
          title,
          dueAt: new Date().toISOString(),
        },
      })
    ).status(),
  ).toBe(201);
  let releaseMe!: () => void;
  let releaseTasks!: () => void;
  const confirmation = new Promise<void>((resolve) => {
    releaseMe = resolve;
  });
  const reconciliation = new Promise<void>((resolve) => {
    releaseTasks = resolve;
  });
  await page.route("**/api/me", async (route) => {
    await confirmation;
    await route.continue();
  });
  await page.route("**/api/tasks?*", async (route) => {
    await reconciliation;
    await route.continue();
  });
  try {
    await page.goto("/", { waitUntil: "domcontentloaded" });
    const task = page.locator(".today-task-title").filter({ hasText: title });
    await expect(task).toBeVisible();
    await expect(page.getByTestId("open-quick")).toBeDisabled();
    await page.evaluate((privateTitle) => {
      const state = { removed: false };
      Object.assign(window, { ssrTaskState: state });
      new MutationObserver((records) => {
        if (
          records.some((record) =>
            Array.from(record.removedNodes).some((node) =>
              node.textContent?.includes(privateTitle),
            ),
          )
        )
          state.removed = true;
      }).observe(document.querySelector("main.content")!, {
        childList: true,
        subtree: true,
      });
    }, title);
    releaseMe();
    await expect(page.getByTestId("open-quick")).toBeEnabled();
    await expect(task).toBeVisible();
    expect(
      await page.evaluate(
        () =>
          (window as unknown as { ssrTaskState: { removed: boolean } })
            .ssrTaskState.removed,
      ),
    ).toBe(false);
    releaseTasks();
    await expect(task).toBeVisible();
  } finally {
    releaseMe();
    releaseTasks();
    await page.unrouteAll({ behavior: "wait" });
  }
});

for (const signedIn of [false, true]) {
  test(`fresh session failure can retry after a ${signedIn ? "signed-in" : "null"} server bootstrap`, async ({
    page,
  }, info) => {
    const locale = info.project.name as TestLocale;
    if (signedIn) await account(page.request, locale, "SSR Retry");
    let failing = true;
    await page.route("**/api/me", async (route) => {
      if (failing)
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ error: "internal_error" }),
        });
      else await route.continue();
    });
    await page.goto("/");
    const retry = page.getByRole("button", {
      name: messages[locale].retry,
      exact: true,
    });
    await expect(retry).toBeVisible();
    await expect(retry).toBeEnabled();
    failing = false;
    await retry.click();
    if (signedIn) await expect(page.getByTestId("open-quick")).toBeEnabled();
    else await expect(page.getByTestId("auth-continue")).toBeVisible();
    await expect(
      page.getByTestId(signedIn ? "open-quick" : "locale-select"),
    ).toBeEnabled();
  });
}

for (const route of [
  "/projects",
  "/calendar",
  "/projects?view=mind",
  "/projects?view=relations",
]) {
  test(`authenticated ${route} paints read-only while browser confirmation is pending`, async ({
    page,
  }, info) => {
    const locale = info.project.name as TestLocale;
    const me = await account(page.request, locale, "SSR route account", "UTC");
    const projectName = `SSR route project ${crypto.randomUUID()}`;
    expect(
      (
        await page.request.post(
          `/api/projects?workspaceId=${me.workspaces[0].id}`,
          {
            data: { name: projectName },
          },
        )
      ).status(),
    ).toBe(201);
    let release!: () => void;
    const confirmation = new Promise<void>((resolve) => {
      release = resolve;
    });
    const protectedReads: string[] = [];
    page.on("request", (request) => {
      const path = new URL(request.url()).pathname;
      if (
        /^\/api\/(projects|tasks|members|runs|calendar|workspaces\/[^/]+\/access)$/.test(
          path,
        )
      )
        protectedReads.push(path);
    });
    await page.route("**/api/me", async (request) => {
      await confirmation;
      await request.continue();
    });
    try {
      const response = await page.goto(route, {
        waitUntil: "domcontentloaded",
      });
      expect(response?.headers()["cache-control"]).toContain("no-store");
      await expect(page.locator("main.content")).toHaveAttribute("inert", "");
      if (route.startsWith("/projects"))
        await expect(page.locator(".projects-title-text")).toHaveText(
          projectName,
        );
      else await expect(page.getByTestId("calendar-previous")).toBeVisible();
      if (route.includes("?view="))
        await expect(page.getByTestId("view-export-open")).toHaveCount(0);
      await expect(page.getByTestId("open-quick")).toBeDisabled();
      expect(protectedReads).toEqual([]);
      release();
      await expect(page.getByTestId("open-quick")).toBeEnabled();
      await expect(page.locator("main.content")).not.toHaveAttribute(
        "inert",
        "",
      );
      if (route.includes("?view="))
        await expect(page.getByTestId("view-export-open")).toBeVisible();
    } finally {
      release();
    }
  });
}

test("calendar loads its Temporal fallback when the browser has no native implementation", async ({
  page,
}, info) => {
  await page.addInitScript(() => {
    Object.defineProperty(globalThis, "Temporal", {
      value: undefined,
      writable: true,
      configurable: true,
    });
  });
  await account(
    page.request,
    info.project.name as TestLocale,
    "Temporal fallback",
    "UTC",
  );
  await page.goto("/calendar");
  await expect(page.getByTestId("calendar-scene")).toBeVisible();
  await expect(page.locator(".sx__calendar")).toBeVisible();
  await expect(page.getByTestId("calendar-previous")).toBeEnabled();
  expect(
    await page.evaluate(
      () =>
        typeof (globalThis as typeof globalThis & { Temporal?: unknown })
          .Temporal,
    ),
  ).toBe("object");
});
