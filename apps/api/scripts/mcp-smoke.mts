// Exercises the local API with the same round trips as the release checklist.
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { FetchLike } from "@modelcontextprotocol/client";
import { createCore, userPrincipal } from "@taff/core";
import { runMcpOAuthRoundTrip } from "./mcp-oauth-round-trip";
import { ROUND_TRIP_SCOPES, runMcpRoundTrip } from "./mcp-round-trip";

export type McpSmokeOptions = Parameters<typeof createCore>[0] & {
  apiOrigin: URL;
  mcpOrigin?: URL;
  demoEmail: string;
  password: string;
  rateLimit: number;
  fixtureTime?: number;
  fetch?: FetchLike;
  rustReads?: boolean;
};

export async function runMcpSmoke(
  options: McpSmokeOptions,
  check: (name: string, condition: boolean, detail?: unknown) => void,
) {
  const apiUrl = new URL("/mcp", options.mcpOrigin ?? options.apiOrigin);
  const send = options.fetch ?? fetch;
  const now = () => options.fixtureTime ?? Date.now();
  const core = createCore(options);
  try {
    const signedIn = await send(
      new URL("/api/auth/sign-in/email", options.apiOrigin),
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          origin: options.authUrl,
        },
        body: JSON.stringify({
          email: options.demoEmail,
          password: options.password,
        }),
      },
    );
    if (!signedIn.ok)
      throw new Error(
        `Demo sign-in failed (${signedIn.status}); run pnpm db:seed first`,
      );
    const person = ((await signedIn.json()) as { user: { id: string } }).user;
    const me = await core.getMe(person.id);
    const workspace = me.workspaces[0];
    const asUser = userPrincipal(person.id);
    const project = await core.createProject(asUser, workspace.id, {
      name: `Smoke-${now()}`,
      stage: "in_service",
      leadId: workspace.memberId,
    });
    const members = await core.listMembers(asUser, workspace.id);
    const agent = members.find((member) => member.kind === "agent");
    if (!agent) throw new Error("The demo workspace has no agent");
    const issued = await core.createAgentToken(asUser, {
      workspaceId: workspace.id,
      memberId: agent.id,
      name: `smoke ${new Date(now()).toISOString()}`,
      scopes: [...ROUND_TRIP_SCOPES],
    });
    await runMcpRoundTrip({
      endpoint: apiUrl,
      token: issued.token,
      agentId: agent.id,
      workspace: { id: workspace.id, memberId: workspace.memberId },
      project,
      rateLimit: options.rateLimit,
      check,
      fetch: send,
      fixtureTime: options.fixtureTime,
      rustReads: options.rustReads,
      revokeToken: async () => {
        await core.revokeAgentToken(asUser, issued.id);
      },
      human: {
        decideGrant: (id, input) => core.decideGrant(asUser, id, input),
        getAgentProfile: (id) => core.getAgentProfile(asUser, id),
        setAgentPermission: (id, input) =>
          core.setAgentPermission(asUser, id, input),
        reviewRun: (id, input) => core.reviewRun(asUser, id, input),
        getReview: (taskId) => core.getReview(asUser, taskId),
        createCompany: (input) =>
          core.createCompany(asUser, workspace.id, input),
        createContact: (input) =>
          core.createContact(asUser, workspace.id, input),
        archiveContact: ({ id, version }) =>
          core.updateContact(asUser, id, { version, archived: true }),
        archiveCompany: ({ id, version }) =>
          core.updateCompany(asUser, id, { version, archived: true }),
        createAgentToken: (input) => core.createAgentToken(asUser, input),
        revokeAgentToken: (id) => core.revokeAgentToken(asUser, id),
        listMcpCalls: () => core.listMcpCalls(asUser, workspace.id),
        getTimeline: (projectId) => core.getTimeline(asUser, projectId),
        dismissSuggestion: (id, input) =>
          core.dismissSuggestion(asUser, id, input),
      },
    });
    // OAuth discovery and exchanges stay on the Node API if only /mcp is fronted.
    const publicOrigin = new URL(options.authUrl).origin;
    await runMcpOAuthRoundTrip({
      endpoint: apiUrl,
      check,
      rustReads: options.rustReads,
      trustAdvertisedResource: true,
      fetch: (input, init) => {
        const url = new URL(input);
        if (url.origin !== publicOrigin && url.origin !== apiUrl.origin)
          return send(url, init);
        if (!options.mcpOrigin) {
          if (url.origin === publicOrigin) url.host = apiUrl.host;
          return send(url, init);
        }
        const target = url.pathname === "/mcp" ? apiUrl : options.apiOrigin;
        return send(new URL(url.pathname + url.search, target), init);
      },
      approve: async (authorizationUrl) => {
        const request = Object.fromEntries(authorizationUrl.searchParams);
        const { redirectTo } = await core.oauth.decide(asUser, {
          request: request as never,
          decision: "approve",
          workspaceId: workspace.id,
          memberId: agent.id,
          scopes: ["tasks:read"],
        });
        return redirectTo;
      },
    });
  } finally {
    await core.close();
  }
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1])
) {
  const env = (name: string) => {
    const value = process.env[name];
    if (!value) throw new Error(`${name} is required`);
    return value;
  };
  const catalog = process.env.MCP_CATALOG ?? "front";
  if (catalog !== "front" && catalog !== "node")
    throw new Error("MCP_CATALOG must be front or node");
  // The front catalog is the Rust API's /mcp; the release stack runs it locally.
  const mcpOrigin =
    process.env.MCP_INTERNAL_URL ?? process.env.API_RS_INTERNAL_URL;
  let failures = 0;
  await runMcpSmoke(
    {
      apiOrigin: new URL(
        process.env.API_INTERNAL_URL ?? "http://127.0.0.1:3001",
      ),
      ...(mcpOrigin ? { mcpOrigin: new URL(mcpOrigin) } : {}),
      rustReads: catalog === "front",
      rateLimit: Number(process.env.MCP_RATE_LIMIT ?? 60),
      databaseUrl: env("DATABASE_URL"),
      authUrl: env("AUTH_URL"),
      authSecret: env("AUTH_SECRET"),
      tokenPepper: env("TOKEN_PEPPER"),
      demoEmail: process.env.DEMO_EMAIL ?? "alex@taff.local",
      password: env("DEMO_PASSWORD"),
    },
    (name, condition, detail) => {
      console.log(
        `${condition ? "ok  " : "FAIL"} ${name}${condition ? "" : ` ${JSON.stringify(detail)}`}`,
      );
      if (!condition) failures++;
    },
  );
  if (failures) {
    console.error(`${failures} MCP smoke check(s) failed`);
    process.exitCode = 1;
  } else console.log("MCP smoke passed");
}
