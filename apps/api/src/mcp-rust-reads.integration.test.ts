import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { type Core, createCore, userPrincipal } from "@taff/core";
import { mcpRustReadNames, mcpRustReads } from "@taff/schemas/mcp-rust-reads";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import apiPackage from "../package.json";

const origin = process.env.TAFF_MCP_RUST_ORIGIN;
const read = "tasks:read";
const write = "tasks:write";
const profiles = ["2025-11-25", "2026-07-28"] as const;
type Era = (typeof profiles)[number];
// The A1c scoped reads: each compares an agent's MCP result with a person's REST
// read of the same task or project. Agent-scoped reads, such as
// agents.memory.list (plan 0006 G1), are covered by their own Rust tests.
const scopedReads = [
  "tasks.criteria.list",
  "tasks.links.list",
  "projects.phases.list",
  "projects.updates.list",
] as const satisfies readonly (typeof mcpRustReadNames)[number][];
type Tool = (typeof scopedReads)[number];
type Scopes = Array<typeof read | typeof write>;
type Site = {
  workspaceId: string;
  agentId: string;
  projectId: string;
  taskId: string;
  unassignedTaskId: string;
};
const paths = {
  "tasks.criteria.list": "/api/task-criteria",
  "tasks.links.list": "/api/task-links",
  "projects.phases.list": "/api/project-phases",
  "projects.updates.list": "/api/project-updates",
} satisfies Record<Tool, string>;

function loopback(raw: string | undefined) {
  const url = URL.parse(raw ?? "");
  assert(
    url &&
      url.protocol === "http:" &&
      ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) &&
      !url.username &&
      !url.password &&
      url.pathname === "/" &&
      !url.search &&
      !url.hash,
    "Rust MCP fixtures require a loopback HTTP origin",
  );
  return url.origin;
}

function fixtureEnv(name: string) {
  const value = process.env[name];
  assert(value, `${name} is required for the isolated Rust MCP fixture`);
  return value;
}

describe.skipIf(!origin)("Rust MCP read authority", () => {
  let core: Core;
  let cookie: string;
  let actor: ReturnType<typeof userPrincipal>;
  let home: Site;
  let target: Site;
  let base: string;
  let auth: string;
  let rpcId = 0;

  const args = (tool: Tool, site: Site, workspaceId?: string) => ({
    ...(tool.startsWith("tasks.")
      ? { taskId: site.taskId }
      : { projectId: site.projectId }),
    ...(workspaceId === undefined ? {} : { workspaceId }),
  });

  async function rest(path: string, data?: unknown) {
    const response = await fetch(new URL(path, base), {
      method: data === undefined ? "GET" : "POST",
      headers: {
        Cookie: cookie,
        Origin: auth,
        "Content-Type": "application/json",
      },
      body: data === undefined ? undefined : JSON.stringify(data),
      redirect: "manual",
      signal: AbortSignal.timeout(5000),
    });
    expect(response.status, path).toBe(data === undefined ? 200 : 201);
    return response.json();
  }

  async function setup(label: string): Promise<Site> {
    const workspace = await core.createWorkspace(actor, {
      name: `A1c ${label} ${randomUUID()}`,
    });
    const agent = await core.createWorkspaceAgent(actor, workspace.id, {
      name: "Read fixture agent",
      kind: "agent",
    });
    for (const capability of ["tasks.read", "tasks.write"] as const)
      await core.setAgentPermission(actor, agent.id, {
        capability,
        decision: "allow",
      });
    const project = await core.createProject(actor, workspace.id, {
      name: "Read fixture project",
    });
    const taskInput = {
      workspaceId: workspace.id,
      ownerId: workspace.memberId,
      projectId: project.id,
    };
    const task = await core.createTask(actor, {
      ...taskInput,
      title: "Assigned task",
      workerId: agent.id,
    });
    const peer = await core.createTask(actor, {
      ...taskInput,
      title: "Assigned peer",
      workerId: agent.id,
    });
    const unassigned = await core.createTask(actor, {
      ...taskInput,
      title: "Unassigned task",
      workerId: null,
    });
    await rest(paths["tasks.criteria.list"], {
      taskId: task.id,
      text: "Fixture criterion",
    });
    await rest(paths["tasks.links.list"], {
      fromTaskId: task.id,
      toTaskId: peer.id,
      kind: "related",
    });
    await rest(paths["projects.phases.list"], {
      projectId: project.id,
      name: "Fixture phase",
      start: "2026-11-28",
      end: "2026-11-30",
    });
    await rest(paths["projects.updates.list"], {
      projectId: project.id,
      health: "on_track",
      body: "Fixture health update",
    });
    return {
      workspaceId: workspace.id,
      agentId: agent.id,
      projectId: project.id,
      taskId: task.id,
      unassignedTaskId: unassigned.id,
    };
  }

  beforeAll(async () => {
    base = loopback(origin);
    auth = loopback(process.env.TAFF_MCP_RUST_AUTH_URL);
    const url = URL.parse(fixtureEnv("TEST_DATABASE_URL"));
    assert(
      url &&
        ["postgres:", "postgresql:"].includes(url.protocol) &&
        ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) &&
        /^\/[a-z0-9_]+_test$/.test(url.pathname) &&
        !url.search &&
        !url.hash,
      "Rust MCP fixtures require a disposable loopback _test database",
    );
    core = createCore({
      databaseUrl: url.href,
      authUrl: auth,
      authSecret: fixtureEnv("TAFF_MCP_RUST_AUTH_SECRET"),
      tokenPepper: fixtureEnv("TAFF_MCP_RUST_TOKEN_PEPPER"),
    });
    const email = `mcp-rust-${randomUUID()}@example.test`;
    const password = `fixture-${randomUUID()}`;
    const { user } = await core.auth.api.signUpEmail({
      body: { name: "Read fixture operator", email, password },
    });
    actor = userPrincipal(user.id);
    const login = await core.auth.api.signInEmail({
      body: { email, password },
      asResponse: true,
    });
    const session = login.headers
      .getSetCookie()
      .find((item) => item.startsWith("better-auth.session_token="));
    assert(login.ok && session);
    cookie = session.split(";")[0]!;
    home = await setup("home");
    target = await setup("target");
  }, 30_000);

  afterAll(async () => {
    await core?.close();
  });

  function issue(scopes: Scopes) {
    return core.createAgentToken(actor, {
      workspaceId: home.workspaceId,
      memberId: home.agentId,
      name: "Read fixture token",
      scopes,
    });
  }

  async function call(
    tool: Tool,
    token: string,
    era: Era,
    toolArgs: Record<string, unknown>,
    expected: unknown,
  ) {
    const id = ++rpcId;
    const modern = era === "2026-07-28";
    const headers = new Headers({
      Authorization: `Bearer ${token}`,
      Accept: "application/json, text/event-stream",
      "Content-Type": "application/json",
      "MCP-Protocol-Version": era,
    });
    const params = {
      name: tool,
      arguments: toolArgs,
      ...(modern
        ? {
            _meta: {
              "io.modelcontextprotocol/protocolVersion": era,
              "io.modelcontextprotocol/clientInfo": {
                name: "taff-rust-read-fixture",
                version: "1",
              },
              "io.modelcontextprotocol/clientCapabilities": {},
            },
          }
        : {}),
    };
    if (modern) {
      headers.set("Mcp-Method", "tools/call");
      headers.set("Mcp-Name", tool);
    }
    const response = await fetch(new URL("/mcp", base), {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id,
        method: "tools/call",
        params,
      }),
      redirect: "manual",
      signal: AbortSignal.timeout(5000),
    });
    expect(response.headers.get("content-type")).toBe("application/json");
    if (expected === "unauthorized") {
      expect(response.status, tool).toBe(401);
      expect(response.headers.get("www-authenticate")).toBe(
        `Bearer realm="taff", resource_metadata="${auth}/.well-known/oauth-protected-resource/mcp"`,
      );
      expect(await response.json()).toEqual({ error: "unauthorized" });
      return;
    }
    expect(response.status, tool).toBe(200);
    const body = await response.json();
    const result = body.result;
    const metadata = modern
      ? {
          resultType: "complete",
          _meta: {
            "io.modelcontextprotocol/serverInfo": {
              name: "taff",
              version: apiPackage.version,
            },
          },
        }
      : {};
    if (typeof expected === "string") {
      expect(body).toEqual({
        jsonrpc: "2.0",
        id,
        result: {
          isError: true,
          content: [{ type: "text", text: expected }],
          ...metadata,
        },
      });
      return;
    }
    expect(body).toEqual({
      jsonrpc: "2.0",
      id,
      result: {
        content: [{ type: "text", text: expect.any(String) }],
        structuredContent: { result: expected },
        ...metadata,
      },
    });
    expect(JSON.parse(result.content[0].text)).toEqual(expected);
    expect(mcpRustReads[tool].result.safeParse(expected).success).toBe(true);
  }

  async function snapshot(tool: Tool, site: Site) {
    const query = new URLSearchParams(args(tool, site));
    const result = await rest(`${paths[tool]}?${query}`);
    expect(Array.isArray(result) ? result.length : result.updates.length).toBe(
      1,
    );
    return result;
  }

  it("matches REST and enforces live scope, assignment, token, grant and workspace authority", async () => {
    const readOnly = await issue([read]);
    const writeOnly = await issue([write]);
    const full = await issue([read, write]);
    const revocable = await issue([read, write]);
    const binding = {
      workspaceId: target.workspaceId,
      memberId: target.agentId,
      scopes: [read, write],
    };
    for (const tool of scopedReads) {
      const current = args(tool, home);
      const expected = await snapshot(tool, home);
      const taskTool = tool.startsWith("tasks.");
      for (const era of profiles)
        await call(tool, full.token, era, current, expected);
      await call(
        tool,
        readOnly.token,
        "2026-07-28",
        current,
        taskTool ? "forbidden" : expected,
      );
      await call(tool, writeOnly.token, "2025-11-25", current, "forbidden");
      await call(
        tool,
        full.token,
        "2025-11-25",
        args(tool, target),
        "forbidden",
      );
      await call(
        tool,
        full.token,
        "2025-11-25",
        args(tool, target, target.workspaceId),
        "forbidden",
      );
      await call(
        tool,
        full.token,
        "2026-07-28",
        { ...current, unexpected: true },
        "invalid_input",
      );
      await call(tool, revocable.token, "2025-11-25", current, expected);
      if (taskTool)
        await call(
          tool,
          full.token,
          "2025-11-25",
          { taskId: home.unassignedTaskId },
          "forbidden",
        );
    }

    await core.setAgentPermission(actor, home.agentId, {
      capability: "tasks.write",
      decision: "deny",
    });
    for (const tool of ["tasks.criteria.list", "tasks.links.list"] as const)
      await call(tool, full.token, "2026-07-28", args(tool, home), "forbidden");
    await core.setAgentPermission(actor, home.agentId, {
      capability: "tasks.write",
      decision: "allow",
    });
    await core.setAgentPermission(actor, home.agentId, {
      capability: "tasks.read",
      decision: "deny",
    });
    for (const tool of scopedReads)
      await call(tool, full.token, "2026-07-28", args(tool, home), "forbidden");
    await core.setAgentPermission(actor, home.agentId, {
      capability: "tasks.read",
      decision: "allow",
    });

    await core.revokeAgentToken(actor, revocable.id);
    for (const tool of scopedReads)
      await call(
        tool,
        revocable.token,
        "2025-11-25",
        args(tool, home),
        "unauthorized",
      );

    await core.setAgentTokenWorkspace(actor, full.id, binding);
    for (const tool of scopedReads)
      await call(
        tool,
        full.token,
        "2026-07-28",
        args(tool, target, target.workspaceId),
        await snapshot(tool, target),
      );
    await core.setAgentTokenWorkspace(actor, full.id, {
      ...binding,
      scopes: [write],
    });
    for (const tool of scopedReads)
      await call(
        tool,
        full.token,
        "2026-07-28",
        args(tool, target, target.workspaceId),
        "forbidden",
      );
    await core.setAgentTokenWorkspace(actor, full.id, {
      ...binding,
      revoked: true,
    });
    for (const tool of scopedReads)
      await call(
        tool,
        full.token,
        "2026-07-28",
        args(tool, target, target.workspaceId),
        "forbidden",
      );

    await core.setAgentTokenWorkspace(actor, full.id, binding);
    await core.archiveWorkspace(actor, target.workspaceId);
    for (const tool of scopedReads)
      await call(
        tool,
        full.token,
        "2026-07-28",
        args(tool, target, target.workspaceId),
        "forbidden",
      );
    await core.archiveWorkspace(actor, home.workspaceId);
    for (const tool of scopedReads)
      await call(
        tool,
        full.token,
        "2026-07-28",
        args(tool, home),
        "unauthorized",
      );
  }, 30_000);
});
