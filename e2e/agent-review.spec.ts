import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { expect, type Page, test } from "@playwright/test";
import {
  agentProfileSchema,
  grantSchema,
  issuedAgentTokenSchema,
  memberListSchema,
  meSchema,
  runDetailSchema,
} from "../packages/schemas/src/index";
import { freshAccount } from "./support/account";
import { openDisclosure } from "./support/disclosures";
import { verifyTestEmail } from "./support/email-verification";
import { selectLocale } from "./support/preferences";
import {
  closeQuickField,
  openQuickAdd,
  openQuickField,
  openUndatedTasks,
} from "./support/tasks";

const labels = {
  en: {
    today: "Today",
    running: "Working",
    paused: "Paused",
    review: "To confirm",
    done: "Done",
    approved: "Approved. The task is complete.",
    changes: "Changes requested",
  },
  "zh-CN": {
    today: "今天",
    running: "工作中",
    paused: "已暂停",
    review: "待确认",
    done: "已完成",
    approved: "已批准，任务已完成。",
    changes: "已要求修改",
  },
  "zh-HK": {
    today: "今天",
    running: "工作中",
    paused: "已暫停",
    review: "待確認",
    done: "已完成",
    approved: "已批准，任務已完成。",
    changes: "已要求修改",
  },
};
type TestLocale = keyof typeof labels;

async function signIn(page: Page, locale: TestLocale) {
  if (!process.env.DEMO_PASSWORD)
    throw new Error("DEMO_PASSWORD must be set before e2e.");
  await page.goto("/");
  await page
    .getByTestId("auth-email")
    .fill(process.env.DEMO_EMAIL ?? "alex@taff.local");
  await page.getByTestId("auth-continue").click();
  await page.getByTestId("auth-password").fill(process.env.DEMO_PASSWORD);
  await page.getByTestId("auth-submit").click();
  await expect(page.getByTestId("today-heading")).toBeVisible();
  await selectLocale(page, locale);
  await expect(page.getByTestId("today-heading")).toHaveText(
    labels[locale].today,
  );
  const meResponse = await page.request.get("/api/me");
  const me = meSchema.parse(await meResponse.json());
  return workspaceAgent(page, me);
}

async function workspaceAgent(
  page: Page,
  me: ReturnType<typeof meSchema.parse>,
) {
  const workspace = me.workspaces[0];
  const membersResponse = await page.request.get(
    `/api/members?workspaceId=${workspace.id}`,
  );
  const members = memberListSchema.parse(await membersResponse.json());
  const agent = members.find((member) => member.kind === "agent");
  if (!agent) throw new Error("Seeded workspace needs an agent.");
  return { me, workspace, agent };
}

async function agentClient(page: Page, workspaceId: string, agentId: string) {
  const response = await page.request.post("/api/agent-tokens", {
    data: {
      workspaceId,
      memberId: agentId,
      name: `review e2e ${Date.now()}`,
      scopes: ["tasks:read", "tasks:write", "inbox:review", "files:write"],
    },
  });
  expect(response.status()).toBe(201);
  const issued = issuedAgentTokenSchema.parse(await response.json());
  const client = new Client({ name: "taff-e2e", version: "0.1.0" });
  await client.connect(
    new StreamableHTTPClientTransport(
      new URL("/mcp", process.env.API_INTERNAL_URL ?? process.env.AUTH_URL),
      { authProvider: { token: async () => issued.token } },
    ),
  );
  return { client, tokenId: issued.id };
}

function payload(result: {
  isError?: boolean;
  content: { type: string; text?: string }[];
}) {
  const block = result.content.find((item) => item.type === "text");
  const errorCode =
    result.isError && /^[a-z_]+$/.test(block?.text ?? "")
      ? block?.text
      : "MCP call failed";
  expect(result.isError, errorCode).not.toBe(true);
  if (!block?.text) throw new Error("MCP result needs text content.");
  return JSON.parse(block.text);
}

test("agent reports real MCP evidence and a person approves it from Inbox", async ({
  page,
}, info) => {
  test.setTimeout(120_000);
  const locale = info.project.name as TestLocale;
  // Each lesson is unique per Agent. Keep this decision out of the shared demo.
  const admin = await freshAccount(page, locale);
  await verifyTestEmail(page, admin.user.id);
  const { workspace, agent } = await workspaceAgent(page, admin);
  const title = `Review flow ${locale} ${Date.now()}`;
  await openQuickAdd(page);
  await page.getByTestId("quick-title").fill(title);
  await openQuickField(page, "worker");
  await expect(page.getByTestId("quick-worker")).toBeEnabled();
  await page.getByTestId("quick-worker").selectOption(agent.id);
  await closeQuickField(page, "worker");
  await page.getByTestId("quick-create").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByTestId("open-quick")).toBeEnabled();
  await openUndatedTasks(page);
  await page.getByRole("link", { name: title, exact: true }).click();
  await expect(page.getByTestId("task-detail-heading")).toHaveText(title);
  await page.getByTestId("run-start").click();
  await expect(page.getByTestId("run-status")).toHaveText(
    labels[locale].running,
  );
  await page.getByTestId("run-pause").click();
  await expect(page.getByTestId("run-status")).toHaveText(
    labels[locale].paused,
  );
  await page.getByTestId("run-resume").click();
  await expect(page.getByTestId("run-status")).toHaveText(
    labels[locale].running,
  );
  await expect(page.getByTestId("run-pause")).toBeEnabled();
  const taskId = new URL(page.url()).pathname.split("/")[2];
  const runsResponse = await page.request.get(
    `/api/runs?workspaceId=${workspace.id}`,
  );
  const runs = (await runsResponse.json()) as { id: string; taskId: string }[];
  const runId = runs.find((run) => run.taskId === taskId)?.id;
  expect(runId).toBeTruthy();
  const { client, tokenId } = await agentClient(page, workspace.id, agent.id);
  try {
    const get = async () =>
      runDetailSchema.parse(
        payload(
          await client.callTool({ name: "runs.get", arguments: { runId } }),
        ),
      );
    let detail = await get();
    const started = performance.now();
    const tools = await client.listTools();
    payload(
      await client.callTool({
        name: "runs.event",
        arguments: {
          runId,
          version: detail.run.version,
          kind: "test",
          title: "MCP discovery check",
          text: `Discovered ${tools.tools.length} tools`,
          testStatus: "passed",
          durationMs: Math.round(performance.now() - started),
          costMicros: 0,
        },
      }),
    );
    detail = await get();
    payload(
      await client.callTool({
        name: "runs.event",
        arguments: {
          runId,
          version: detail.run.version,
          kind: "source",
          title: "Tool discovery source",
          sourceUrl: new URL("/mcp", process.env.AUTH_URL).href,
        },
      }),
    );
    detail = await get();
    const profileResponse = await page.request.get(`/api/agents/${agent.id}`);
    expect(profileResponse.status()).toBe(200);
    const profile = agentProfileSchema.parse(await profileResponse.json());
    const attachmentPermission = profile.permissions.find(
      ({ capability }) => capability === "files.attach",
    );
    expect(attachmentPermission).toBeDefined();
    if (attachmentPermission?.decision === "ask") {
      const requested = await page.request.post(
        `/api/agents/${agent.id}/grants`,
        {
          data: {
            capability: "files.attach",
            taskId,
            reason: `Attach this test task's MCP evidence ${locale}`,
          },
        },
      );
      expect(requested.status()).toBe(201);
      const grant = grantSchema.parse(await requested.json());
      expect(grant).toMatchObject({
        workspaceId: workspace.id,
        agentId: agent.id,
        capability: "files.attach",
        taskId,
        runId: null,
        status: "pending",
      });
      const decision = await page.request.post(
        `/api/grants/${grant.id}/decision`,
        {
          data: {
            decision: "allow",
            expiresAt: new Date(Date.now() + 3600000).toISOString(),
          },
        },
      );
      expect(decision.status()).toBe(200);
      const allowed = grantSchema.parse(await decision.json());
      expect(allowed).toMatchObject({
        id: grant.id,
        taskId,
        capability: "files.attach",
        status: "allowed",
        decidedBy: workspace.memberId,
      });
      expect(Date.parse(allowed.expiresAt ?? "")).toBeGreaterThan(Date.now());
    } else expect(attachmentPermission?.decision).toBe("allow");
    const content = `<script>window.__taffInjected = true</script>\nDiscovered ${tools.tools.length} tools through the real MCP client.`;
    payload(
      await client.callTool({
        name: "files.attach",
        arguments: {
          runId,
          version: detail.run.version,
          name: "discovery.html",
          mimeType: "text/html",
          content,
          diff: "+ Verified MCP tool discovery",
          sourceUrl: new URL("/mcp", process.env.AUTH_URL).href,
        },
      }),
    );
    detail = await get();
    payload(
      await client.callTool({
        name: "runs.submit",
        arguments: {
          runId,
          version: detail.run.version,
          summary: "Tool discovery verified with the official client",
        },
      }),
    );
    await page.reload();
    await expect(page.getByTestId("task-status")).toHaveText(
      labels[locale].review,
    );
    await page.goto("/inbox");
    const item = page.getByTestId("inbox-item").filter({ hasText: title });
    await expect(item).toBeVisible();
    await item.getByTestId("inbox-snooze").click();
    await expect(item).toHaveCount(0);
    const undo =
      locale === "en" ? "Undo" : locale === "zh-CN" ? "撤销" : "復原";
    await page.getByRole("button", { name: undo, exact: true }).click();
    await expect(item).toBeVisible();
    await item.getByTestId("inbox-open-review").click();
    await expect(page.getByTestId("artifact-preview")).toHaveText(content);
    await expect(page.getByTestId("artifact-diff")).toHaveText(
      "+ Verified MCP tool discovery",
    );
    expect(await page.evaluate(() => "__taffInjected" in window)).toBe(false);
    await expect(
      page.getByText("MCP discovery check", { exact: true }).first(),
    ).toBeVisible();
    await expect(
      page.getByText("Tool discovery source", { exact: true }).first(),
    ).toBeVisible();
    const artifact = page.getByTestId("review-artifact");
    const originalViewport = page.viewportSize();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/tasks/${taskId}/review`);
    const standalone = page.locator(".review-view");
    await expect(standalone.getByTestId("review-artifact")).toBeVisible();
    const phone = await standalone.evaluate((element) => {
      const bounds = (node: Element) => {
        const rect = node.getBoundingClientRect();
        return { left: rect.left, right: rect.right };
      };
      return {
        root: bounds(element),
        gutter: Number.parseFloat(
          getComputedStyle(element).getPropertyValue("--gutter"),
        ),
        heading: bounds(element.querySelector(".deliverables > h2")!),
        card: bounds(element.querySelector('[data-testid="review-artifact"]')!),
        scrollWidth: document.documentElement.scrollWidth,
        viewportWidth: window.innerWidth,
      };
    });
    await page.screenshot({ path: info.outputPath("review-phone-gutter.png") });
    expect(phone.gutter).toBeGreaterThan(0);
    for (const bounds of [phone.heading, phone.card]) {
      expect(bounds.left).toBeGreaterThanOrEqual(
        phone.root.left + phone.gutter,
      );
      expect(bounds.right).toBeLessThanOrEqual(phone.root.right - phone.gutter);
    }
    expect(phone.scrollWidth).toBeLessThanOrEqual(phone.viewportWidth);
    await page.setViewportSize({ width: 1280, height: 800 });
    const desktop = await standalone
      .locator(".review-layout")
      .evaluate((element) => {
        const style = getComputedStyle(element);
        return {
          left: style.paddingLeft,
          right: style.paddingRight,
          columns: style.gridTemplateColumns.split(" ").length,
        };
      });
    expect(desktop).toEqual({ left: "0px", right: "0px", columns: 2 });
    if (originalViewport) await page.setViewportSize(originalViewport);
    await artifact
      .getByTestId("item-comment")
      .fill("Verified the reported discovery output.");
    await artifact.getByTestId("item-comment-submit").click();
    await expect(
      artifact.getByText("Verified the reported discovery output.", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.getByTestId("review-approve")).toBeDisabled();
    await artifact.getByTestId("item-approve").click();
    for (const key of ["matchesDescription", "verifiable", "withinPermissions"])
      await page.getByTestId(`review-check-${key}`).check();
    await expect(page.getByTestId("review-approve")).toBeEnabled();
    await page
      .getByTestId("review-comment")
      .fill("Please include a second verification artifact.");
    await page.getByTestId("review-request-changes").click();
    await expect(page.getByTestId("run-status")).toHaveText(
      labels[locale].changes,
    );
    await expect(page.getByTestId("review-readonly")).toBeVisible();
    detail = await get();
    payload(
      await client.callTool({
        name: "runs.control",
        arguments: { runId, version: detail.run.version, action: "resume" },
      }),
    );
    detail = await get();
    payload(
      await client.callTool({
        name: "files.attach",
        arguments: {
          runId,
          version: detail.run.version,
          name: "verification.txt",
          mimeType: "text/plain",
          content: `Tool count independently verified: ${tools.tools.length}`,
        },
      }),
    );
    detail = await get();
    payload(
      await client.callTool({
        name: "runs.submit",
        arguments: {
          runId,
          version: detail.run.version,
          summary: "Included the requested verification artifact",
        },
      }),
    );
    // The new review cycle remounts its native disclosure after submission.
    await expect(page.getByTestId("run-status")).toHaveText(
      labels[locale].review,
    );
    await openDisclosure(page, "run-details");
    await page.getByTestId("run-refresh").click();
    await expect(page.getByTestId("run-status")).toHaveText(
      labels[locale].review,
    );
    await expect(page.getByTestId("review-artifact")).toHaveCount(2);
    for (const key of ["matchesDescription", "verifiable", "withinPermissions"])
      await expect(page.getByTestId(`review-check-${key}`)).not.toBeChecked();
    await expect(page.getByTestId("review-approve")).toBeDisabled();
    for (const item of await page.getByTestId("review-artifact").all())
      await item.getByTestId("item-approve").click();
    for (const key of ["matchesDescription", "verifiable", "withinPermissions"])
      await page.getByTestId(`review-check-${key}`).check();
    await expect(page.getByTestId("review-approve")).toBeEnabled();
    await page.getByTestId("review-approve").click();
    await expect(page.getByTestId("review-task-status")).toHaveText(
      labels[locale].done,
    );
    await expect(page.getByTestId("review-readonly")).toHaveText(
      labels[locale].approved,
    );
    await page.screenshot({
      path: `/tmp/taff-m3-review-${locale}.png`,
      fullPage: true,
    });
    await page.goto("/inbox");
    await expect(
      page.getByTestId("inbox-item").filter({ hasText: title }),
    ).toHaveCount(0);
    const result = await page.request.get(`/api/tasks/${taskId}`);
    expect((await result.json()).status).toBe("done");
    // This human approval makes a suggestion eligible for a separate decision.
    await page.goto(`/agents/${agent.id}`);
    const suggestions = page.getByTestId("memory-proposals");
    await suggestions.getByTestId("proposal-scan").click();
    const suggestion = suggestions.locator(`[data-run="${runId}"]`);
    await expect(suggestion).toHaveAttribute("data-status", "pending");
    await expect(suggestion.getByRole("link")).toHaveAttribute(
      "href",
      `/tasks/${taskId}/review`,
    );
    await suggestion.getByTestId("proposal-edit").click();
    const revised = `Verify tool discovery and report evidence. ${title}`;
    const note = page
      .getByTestId("agent-memory-note")
      .filter({ hasText: revised });
    await suggestion.getByRole("textbox").fill(revised);
    await expect(note).toHaveCount(0);
    await suggestion.getByTestId("proposal-save").click();
    await expect(note).toHaveAttribute("data-status", "approved");
    await suggestions.getByTestId("proposal-scan").click();
    await expect(suggestions.getByTestId("proposal-scan")).toBeEnabled();
    await expect(suggestion).toHaveAttribute("data-status", "approved");
    await expect(note).toHaveCount(1);
  } finally {
    await client.close();
    await page.request.delete(`/api/agent-tokens/${tokenId}`);
  }
});

test("agent permission settings persist, Inbox grants expire, and cancel supports the keyboard", async ({
  page,
}, info) => {
  const locale = info.project.name as TestLocale;
  const { workspace, agent } = await signIn(page, locale);
  await page.goto(`/agents/${agent.id}`);
  await expect(page.getByTestId("agent-profile-heading")).toHaveText(
    agent.name,
  );
  await page.getByTestId("permission-web.search-ask").click();
  await expect(page.getByTestId("permission-web.search-ask")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await openDisclosure(page, "agent-settings-details");
  await expect(page.getByTestId("agent-policy")).not.toBeEditable();
  await page.getByTestId("agent-supervisor").selectOption(workspace.memberId);
  await page.getByTestId("agent-save").click();
  await expect(page.getByTestId("agent-save")).toBeEnabled();
  await page.reload();
  await openDisclosure(page, "agent-settings-details");
  await expect(page.getByTestId("agent-policy")).not.toBeEditable();
  await expect(page.getByTestId("agent-supervisor")).toHaveValue(
    workspace.memberId,
  );
  const profile = agentProfileSchema.parse(
    await (await page.request.get(`/api/agents/${agent.id}`)).json(),
  );
  await openDisclosure(page, "agent-change-history");
  expect(profile.history.length).toBeGreaterThan(0);
  await expect(
    page.getByTestId("agent-change-history").locator(".history-list > li"),
  ).toHaveCount(profile.history.length);
  await page.screenshot({
    path: `/tmp/taff-m3-profile-${locale}.png`,
    fullPage: true,
  });
  const created = await page.request.post("/api/tasks", {
    data: {
      workspaceId: workspace.id,
      title: `Cancel flow ${locale} ${Date.now()}`,
      ownerId: workspace.memberId,
      workerId: agent.id,
    },
  });
  expect(created.status()).toBe(201);
  const task = (await created.json()) as { id: string };
  await page.goto(`/tasks/${task.id}`);
  await page.getByTestId("run-start").click();
  await expect(page.getByTestId("run-status")).toHaveText(
    labels[locale].running,
  );
  const reason = `Web access ${locale} ${Date.now()}`;
  const grantResponse = await page.request.post(
    `/api/agents/${agent.id}/grants`,
    { data: { capability: "web.search", taskId: task.id, reason } },
  );
  expect(grantResponse.status()).toBe(201);
  const grant = (await grantResponse.json()) as { id: string };
  await page.goto("/inbox");
  await page.getByTestId("inbox-tab-blockers").click();
  const blocker = page.getByTestId("inbox-item").filter({ hasText: reason });
  await expect(blocker).toHaveAttribute("data-kind", "blocker");
  await blocker.getByTestId("inbox-grant-access").click();
  const grantCard = page.getByTestId("grant-card").filter({ hasText: reason });
  await expect(grantCard).toBeVisible();
  await grantCard
    .locator(`select[id="grant-expiry-${grant.id}"]`)
    .selectOption("1");
  await grantCard.getByTestId("grant-allow").click();
  await expect(grantCard.getByTestId("grant-revoke")).toBeEnabled();
  const updatedProfile = agentProfileSchema.parse(
    await (await page.request.get(`/api/agents/${agent.id}`)).json(),
  );
  const allowed = updatedProfile.grants.find((entry) => entry.id === grant.id);
  expect(allowed?.status).toBe("allowed");
  expect(Date.parse(allowed?.expiresAt ?? "") - Date.now()).toBeGreaterThan(
    55 * 60_000,
  );
  expect(Date.parse(allowed?.expiresAt ?? "") - Date.now()).toBeLessThan(
    65 * 60_000,
  );
  await grantCard.getByTestId("grant-revoke").click();
  await expect(grantCard.getByTestId("grant-revoke")).toHaveCount(0);
  await page.goto("/inbox");
  await expect(
    page.getByTestId("inbox-item").filter({ hasText: reason }),
  ).toHaveCount(0);
  await page.goto(`/tasks/${task.id}`);
  await page.getByTestId("run-cancel").click();
  await expect(page.locator("dialog.confirm-dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("dialog.confirm-dialog")).not.toBeVisible();
  await expect(page.getByTestId("run-cancel")).toBeFocused();
  await page.getByTestId("run-cancel").click();
  const cancel =
    locale === "en"
      ? "Cancel run"
      : locale === "zh-CN"
        ? "取消执行"
        : "取消執行";
  await page
    .locator("dialog.confirm-dialog")
    .getByRole("button", { name: cancel, exact: true })
    .click();
  await expect(page.locator("dialog.confirm-dialog")).not.toBeVisible();
  const canceled =
    locale === "en" ? "Canceled" : locale === "zh-CN" ? "已取消" : "已取消";
  await expect(page.getByTestId("run-status")).toHaveText(canceled);
});
