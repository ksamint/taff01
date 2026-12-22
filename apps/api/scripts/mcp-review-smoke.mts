// Run only on a seeded loopback demo. Supply DEMO_PASSWORD in the process
// environment, DATABASE_URL and REVIEW_WEB_ORIGIN. This leaves two reviewed
// tasks and their audit records. The temporary agent credential is revoked.
import {
  agentProfileSchema,
  completionEvidenceSchema,
  grantSchema,
  inboxSchema,
  issuedAgentTokenSchema,
  memberListSchema,
  meSchema,
  reviewWorkspaceSchema,
  runDetailSchema,
  runSchema,
  taskSchema,
} from "@taff/schemas";
import { connectDatabase } from "../../../packages/db/src/index";
import {
  mcpProtocol,
  modernCatalogRequest,
} from "../../../scripts/replay/wire.mts";

const web = new URL(process.env.REVIEW_WEB_ORIGIN ?? "http://localhost:3000");
let stage = "local configuration";
let cookie = "";
function check(value: unknown): asserts value {
  if (!value) throw new Error("review smoke failed");
}

async function human(
  path: string,
  data?: unknown,
  method = data ? "POST" : "GET",
  status?: number,
) {
  const response = await fetch(new URL(path, web), {
    method,
    headers: { origin: web.origin, cookie, "Content-Type": "application/json" },
    body: data ? JSON.stringify(data) : undefined,
    redirect: "error",
    signal: AbortSignal.timeout(20000),
  });
  if (!(status ? response.status === status : response.ok)) {
    stage += " HTTP " + response.status;
    check(false);
  }
  if (path === "/api/auth/sign-in/email") {
    cookie = response.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
    check(cookie);
    return;
  }
  return response.status === 204 ? undefined : response.json();
}

function mcp(token: string, modern: boolean) {
  let id = 0;
  return async (name?: string, args: Record<string, unknown> = {}) => {
    const method = name ? "tools/call" : "tools/list";
    stage = name ?? method;
    const headers = new Headers({
      Authorization: `Bearer ${token}`,
      Accept: "application/json, text/event-stream",
      "Content-Type": "application/json",
      "MCP-Protocol-Version": modern ? mcpProtocol : "2025-11-25",
    });
    if (modern) {
      headers.set("Mcp-Method", method);
      if (name) headers.set("Mcp-Name", name);
    }
    const response = await fetch(new URL("/mcp", web), {
      method: "POST",
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(20000),
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: ++id,
        method,
        params: {
          ...(name ? { name, arguments: args } : {}),
          ...(modern ? modernCatalogRequest().params : {}),
        },
      }),
    });
    stage += " HTTP " + response.status;
    check(response.ok);
    const body = await response.text();
    const { result } = JSON.parse(body.match(/^data: (.*)$/m)?.[1] ?? body);
    check(result && !result.isError);
    if (!name)
      return result.tools.map(
        (tool: { name: string }) => tool.name,
      ) as string[];
    return JSON.parse(result.content[0].text) as unknown;
  };
}

async function main() {
  const { DATABASE_URL, DEMO_PASSWORD, DEMO_EMAIL } = process.env;
  check(DATABASE_URL && DEMO_PASSWORD);
  const database = new URL(DATABASE_URL);
  const local = (url: URL) =>
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) && !url.search;
  check(
    local(web) && web.protocol === "http:" && !web.username && !web.password,
  );
  check(
    local(database) && ["postgres:", "postgresql:"].includes(database.protocol),
  );
  stage = "demo login";
  await human("/api/auth/sign-in/email", {
    email: DEMO_EMAIL ?? "alex@taff.local",
    password: DEMO_PASSWORD,
  });
  stage = "demo organization";
  const me = meSchema.parse(await human("/api/me"));
  const workspace = me.workspaces.find((ws) => ws.role === "admin");
  check(workspace);
  const workspaceId = workspace.id;
  const members = memberListSchema.parse(
    await human(`/api/members?workspaceId=${workspaceId}`),
  );
  const agent = members.find((member) => member.kind === "agent");
  check(agent);
  const profile = agentProfileSchema.parse(
    await human(`/api/agents/${agent.id}`),
  );
  stage = "issue temporary token";
  const issued = issuedAgentTokenSchema.parse(
    await human("/api/agent-tokens", {
      workspaceId,
      memberId: agent.id,
      name: `Local review proof ${Date.now()}`,
      scopes: ["tasks:read", "tasks:write", "inbox:review", "files:write"],
    }),
  );
  const db = connectDatabase(DATABASE_URL);
  try {
    for (const modern of [false, true]) {
      const era = modern ? "modern" : "legacy";
      const call = mcp(issued.token, modern);
      const tools = await call();
      check(Array.isArray(tools) && tools.includes("agents.memory.list"));
      await call("agents.memory.list");
      const content = `Local MCP catalog (${era})\n${tools.sort().join("\n")}`;
      const task = taskSchema.parse(
        await call("tasks.create", {
          ownerId: workspace.memberId,
          title: `MCP catalog review · ${era} · ${Date.now()}`,
        }),
      );
      check(task.workerId === agent.id);
      const taskId = task.id;
      const run = runSchema.parse(await call("runs.start", { taskId }));
      const runId = run.id;
      const detail = async () =>
        runDetailSchema.parse(await call("runs.get", { runId })).run;
      if (
        profile.permissions.some(
          (p) => p.capability === "files.attach" && p.decision === "ask",
        )
      ) {
        const grant = grantSchema.parse(
          await call("grants.request", {
            taskId,
            runId,
            agentId: agent.id,
            capability: "files.attach",
            reason: "Attach the observed local tool catalog",
          }),
        );
        stage = "approve scoped fixture grant";
        await human(`/api/grants/${grant.id}/decision`, {
          decision: "allow",
          expiresAt: new Date(Date.now() + 600000).toISOString(),
        });
        const paused = await detail();
        if (paused.status === "paused")
          await call("runs.control", {
            runId,
            version: paused.version,
            action: "resume",
          });
      }
      await call("files.attach", {
        runId,
        version: (await detail()).version,
        name: "catalog.txt",
        mimeType: "text/plain",
        content,
      });
      if (modern) {
        await call("runs.submit", {
          runId,
          version: (await detail()).version,
          summary: "Observed MCP tool catalog",
          requestReview: false,
        });
      } else {
        await call("inbox.request_review", { taskId });
      }
      check((await detail()).status === "needs_review");
      stage = "pending review and Inbox";
      const review = reviewWorkspaceSchema.parse(
        await human(`/api/tasks/${taskId}/review`),
      );
      check(
        review.run.id === runId &&
          review.task.status === "needs_review" &&
          review.canReview,
      );
      check(
        review.artifacts.length === 1 &&
          review.artifacts[0].content === content,
      );
      const notices = async () =>
        inboxSchema
          .parse(
            await human(`/api/inbox?workspaceId=${workspaceId}&tab=reviews`),
          )
          .items.filter((i) => i.runId === runId);
      check((await notices()).length === 1);
      stage = "fixture reviewer approval";
      const approval = {
        version: review.run.version,
        decision: "approve",
        checks: {
          matchesDescription: true,
          verifiable: true,
          withinPermissions: true,
        },
        items: [{ artifactId: review.artifacts[0].id, decision: "approve" }],
      };
      const path = `/api/runs/${runId}/review`;
      check(
        runSchema.parse(await human(path, approval)).status === "completed",
      );
      stage = "reject replay";
      await human(path, approval, "POST", 409);
      stage = "resolved Inbox and task";
      check((await notices()).length === 0);
      check(
        taskSchema.parse(await human(`/api/tasks/${taskId}`)).status === "done",
      );
      check((await detail()).status === "completed");
      stage = "Rust evidence";
      const evidence = completionEvidenceSchema.parse(
        await human(`/api/run-reviews/${runId}/completion-evidence`),
      );
      check(
        evidence.outcome === "accepted" &&
          !evidence.canReview &&
          !evidence.retrospective,
      );
      stage = "one audited artifact decision";
      const audit = await db.client`
        SELECT i.id FROM review_items i JOIN activity a
          ON a.workspace_id=i.workspace_id AND a.resource_id=i.id::text AND a.action='review_items.insert'
        WHERE i.run_id=${runId} AND i.decision='approve' AND i.reviewed_by=${workspace.memberId}
          AND a.actor_id=${me.user.id}`;
      check(audit.length === 1);
      console.log(
        `${era} MCP via web + Rust, artifact, Inbox, approval, replay, task, run and audit passed`,
      );
    }
  } finally {
    const previous = stage;
    stage = "revoke temporary token";
    await db.close();
    await human(`/api/agent-tokens/${issued.id}`, undefined, "DELETE");
    stage = previous;
  }
}

// Never print exception text, HTTP bodies, headers or request parameters.
main().catch(() => {
  console.error("Local review smoke failed at", stage);
  process.exitCode = 1;
});
