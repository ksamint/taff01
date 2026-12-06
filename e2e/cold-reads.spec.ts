import { expect, test } from "@playwright/test";
import { projectSchema } from "../packages/schemas/src/index";
import { freshAccount, type TestLocale } from "./support/account";

test("cold routes read workspace data once and recheck roles on first socket open", async ({
  page,
  browser,
}, info) => {
  const me = await freshAccount(page, info.project.name as TestLocale);
  const workspace = me.workspaces[0];
  const result = await page.request.post(
    `/api/projects?workspaceId=${workspace.id}`,
    { data: { name: "Cold-read board" } },
  );
  expect(result.status()).toBe(201);
  const project = projectSchema.parse(await result.json());
  for (let index = 1; index <= 12; index++) {
    const response = await page.request.post("/api/tasks", {
      data: {
        workspaceId: workspace.id,
        projectId: project.id,
        ownerId: workspace.memberId,
        title: `Cold-read card ${index}`,
      },
    });
    expect(response.status()).toBe(201);
  }
  // Use the signed-in browser's saved preferences with a cold HTTP cache.
  const storageState = await page.context().storageState();
  for (const [path, ready] of [
    ["/", "today-heading"],
    [`/projects/${project.id}`, "project-filters"],
    ["/orgs", `workspace-${workspace.id}`],
  ]) {
    const context = await browser.newContext({
      baseURL: process.env.AUTH_URL,
      storageState,
      viewport: page.viewportSize(),
      serviceWorkers: "block",
    });
    try {
      const cold = await context.newPage();
      // Keep the actual handshake and role check. Ignore unrelated job events.
      await cold.routeWebSocket("**/api/realtime?*", (socket) => {
        const server = socket.connectToServer();
        server.onMessage(() => {});
      });
      const reads = new Map<string, number>();
      cold.on("request", (request) => {
        const { pathname, search } = new URL(request.url());
        if (request.method() !== "GET" || !pathname.startsWith("/api/")) return;
        const key = pathname + search;
        reads.set(key, (reads.get(key) ?? 0) + 1);
      });
      await cold.goto(path);
      await expect(cold.getByTestId(ready)).toBeVisible();
      if (path.startsWith("/projects/")) {
        await expect(cold.getByTestId("board-task")).toHaveCount(12);
      }
      await expect.poll(() => reads.get("/api/me")).toBe(2);
      await cold.waitForLoadState("networkidle");
      const dataReads = [...reads].filter(([url]) => url !== "/api/me");
      expect(
        dataReads.filter(([, count]) => count > 1),
        path,
      ).toEqual([]);
      // Today six (CN-8.1); the board eight; Organizations nine, with its
      // time zone (WS-TZ).
      expect(dataReads.length, path).toBeLessThanOrEqual(
        path === "/" ? 6 : path === "/orgs" ? 9 : 8,
      );
    } finally {
      await context.close();
    }
  }
});

test.describe("timeline read order", () => {
  // The service worker would serve the held chunk from its own cache.
  test.use({ serviceWorkers: "block" });

  test("the timeline asks for its rows while its code is still loading (CN-8.2)", async ({
    page,
  }, info) => {
    const me = await freshAccount(page, info.project.name as TestLocale);
    const workspace = me.workspaces[0];
    const result = await page.request.post(
      `/api/projects?workspaceId=${workspace.id}`,
      { data: { name: "Timeline read order" } },
    );
    expect(result.status()).toBe(201);
    const project = projectSchema.parse(await result.json());
    await page.goto(`/projects/${project.id}`);
    await expect(page.getByTestId("project-filters")).toBeVisible();
    const reads = new Map<string, number>();
    page.on("request", (request) => {
      const { pathname } = new URL(request.url());
      if (request.method() === "GET" && pathname.startsWith("/api/"))
        reads.set(pathname, (reads.get(pathname) ?? 0) + 1);
    });
    let release!: () => void;
    const ready = new Promise<void>((resolve) => {
      release = resolve;
    });
    let held = 0;
    await page.route("**/_next/static/chunks/**", async (route) => {
      if (route.request().resourceType() === "script") {
        held++;
        await ready;
      }
      await route.continue();
    });
    try {
      await page.getByTestId("project-view-more").click();
      await page.getByTestId("project-view-timeline").click();
      await expect.poll(() => held).toBeGreaterThan(0);
      await expect
        .poll(() => reads.get(`/api/projects/${project.id}/timeline`))
        .toBe(1);
      await expect.poll(() => reads.get("/api/project-phases")).toBe(1);
      await expect(page.getByTestId("timeline-view")).toHaveCount(0);
    } finally {
      release();
    }
    await expect(page.getByTestId("timeline-view")).toBeVisible();
    await page.waitForLoadState("networkidle");
    expect(reads.get(`/api/projects/${project.id}/timeline`)).toBe(1);
    expect(reads.get("/api/project-phases")).toBe(1);
  });
});
