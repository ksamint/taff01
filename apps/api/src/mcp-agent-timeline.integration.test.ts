import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { createCore, userPrincipal } from "@taff/core";
import { Redis } from "ioredis";
import { describe, expect, it } from "vitest";
import { connectDatabase } from "../../../packages/db/src/index";
import { validatePng } from "../../../scripts/replay/timeline-image.mts";
import {
  mcpProtocol,
  modernCatalogRequest,
} from "../../../scripts/replay/wire.mts";
import apiPackage from "../package.json";

const rust = process.env.TAFF_MCP_RUST_ORIGIN;
const locales = ["zh-HK", "en"] as const;
const legacy = "2025-11-25";
const sha256 = (value: string | Buffer) =>
  createHash("sha256").update(value).digest("hex");
const minute = () => Math.floor(Date.now() / 60_000);

function fixtureEnv(name: string) {
  const value = process.env[name];
  assert(value, `${name} is required for the isolated MCP image fixture`);
  return value;
}

function serviceUrl(name: string, protocols: string[]) {
  const url = URL.parse(fixtureEnv(name));
  assert(
    url &&
      protocols.includes(url.protocol) &&
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) &&
      !url.search &&
      !url.hash,
    "MCP image fixtures require isolated loopback services",
  );
  return url;
}

function origin(name: string) {
  const url = serviceUrl(name, ["http:", "https:"]);
  assert(url.pathname === "/" && !url.username && !url.password);
  return url.origin;
}

async function stableWindow() {
  const remaining = 60_000 - (Date.now() % 60_000);
  if (remaining < 5000) await sleep(remaining + 100);
  return minute();
}

describe.skipIf(!rust)("MCP agent timeline image parity", () => {
  it("matches Node before phases and shares the agent export quota", async () => {
    const node = origin("TAFF_MCP_NODE_ORIGIN");
    const front = origin("TAFF_MCP_RUST_ORIGIN");
    const auth = origin("TAFF_MCP_RUST_AUTH_URL");
    assert.notEqual(front, node);
    const db = serviceUrl("TEST_DATABASE_URL", ["postgres:", "postgresql:"]);
    assert(/^\/[a-z0-9_]+_test$/.test(db.pathname));
    const cache = serviceUrl("TAFF_MCP_RUST_REDIS_URL", ["redis:"]);
    assert(cache.pathname === "" || cache.pathname === "/");
    const core = createCore({
      databaseUrl: db.href,
      authUrl: auth,
      authSecret: fixtureEnv("TAFF_MCP_RUST_AUTH_SECRET"),
      tokenPepper: fixtureEnv("TAFF_MCP_RUST_TOKEN_PEPPER"),
    });
    const connection = connectDatabase(db.href);
    const redis = new Redis(cache.href, {
      lazyConnect: true,
      maxRetriesPerRequest: 0,
      retryStrategy: () => null,
    });
    try {
      await redis.connect();
      const email = `mcp-image-${randomUUID()}@example.test`;
      const password = `fixture-${randomUUID()}`;
      const { user } = await core.auth.api.signUpEmail({
        body: { name: "Image fixture issuer", email, password },
      });
      await core.updateProfile(user.id, {
        locale: "zh-HK",
        tz: "Asia/Hong_Kong",
      });
      const actor = userPrincipal(user.id);
      const workspace = await core.createWorkspace(actor, {
        name: `A3 image ${randomUUID()}`,
      });
      const agent = await core.createWorkspaceAgent(actor, workspace.id, {
        name: "A3 / 觀測",
        kind: "agent",
      });
      const quotaAgent = await core.createWorkspaceAgent(actor, workspace.id, {
        name: "A3 shared quota",
        kind: "agent",
      });
      const project = await core.createProject(actor, workspace.id, {
        name: "Agent image fixture",
      });
      await core.createTask(actor, {
        workspaceId: workspace.id,
        projectId: project.id,
        ownerId: workspace.memberId,
        workerId: agent.id,
        title: "Image fixture task",
        dueAt: "2099-01-03T00:00:00Z",
      });
      const both = ["tasks:read", "summaries:read"] as const;
      function token(
        memberId: string,
        scopes: readonly (typeof both)[number][] = both,
      ) {
        return core.createAgentToken(actor, {
          workspaceId: workspace.id,
          memberId,
          scopes: [...scopes],
          name: "A3 image replay",
        });
      }
      const bearer = await token(agent.id);
      const timeline = {
        view: "timeline",
        projectId: project.id,
        workspaceId: workspace.id,
      };
      async function audit(agentId: string) {
        return connection.client`
          select id, workspace_id, actor_id, action, resource_id, trace_id, details
          from activity where actor_id = ${agentId} and action = 'view.export'
        `;
      }

      async function call(
        target: string,
        rawToken: string,
        era: string,
        args: Record<string, string>,
      ) {
        const modern = era === mcpProtocol;
        const headers = new Headers({
          Authorization: `Bearer ${rawToken}`,
          Accept: "application/json, text/event-stream",
          "Content-Type": "application/json",
          "MCP-Protocol-Version": era,
        });
        const params = {
          name: "views.image",
          arguments: args,
          ...(modern ? modernCatalogRequest().params : {}),
        };
        if (modern) {
          headers.set("Mcp-Method", "tools/call");
          headers.set("Mcp-Name", "views.image");
        }
        const reply = await fetch(new URL("/mcp", target), {
          method: "POST",
          headers,
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 7,
            method: "tools/call",
            params,
          }),
          redirect: "manual",
          signal: AbortSignal.timeout(13_000),
        });
        expect(reply.status).toBe(200);
        expect(reply.headers.get("content-type")).toBe("application/json");
        const { result, ...rpc } = await reply.json();
        const envelope = modern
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
        expect(rpc).toEqual({ jsonrpc: "2.0", id: 7 });
        return { result, envelope };
      }

      async function image(
        target: string,
        issued: typeof bearer,
        memberId: string,
        era: string,
        scope: "timeline" | "project",
        locale?: (typeof locales)[number],
      ) {
        const before = new Set((await audit(memberId)).map(({ id }) => id));
        const { result, envelope } = await call(target, issued.token, era, {
          ...timeline,
          view: scope,
          ...(locale ? { locale, criticalPath: "hide" } : {}),
        });
        const { content, ...shape } = result;
        expect(shape).toEqual(envelope);
        expect(content).toHaveLength(2);
        const [text, image] = content;
        expect(Object.keys(text).sort()).toEqual(["text", "type"]);
        expect(Object.keys(image).sort()).toEqual(["data", "mimeType", "type"]);
        expect([text.type, image.type, image.mimeType]).toEqual([
          "text",
          "image",
          "image/png",
        ]);
        expect(typeof image.data).toBe("string");
        const metadata = JSON.parse(text.text);
        expect(metadata).toEqual({
          contentHash: expect.stringMatching(/^[a-f0-9]{64}$/),
          fileName: expect.any(String),
        });
        expect(
          metadata.fileName.endsWith(
            `-${metadata.contentHash.slice(0, 8)}.png`,
          ),
        ).toBe(true);
        if (memberId === agent.id)
          expect(metadata.fileName).toMatch(
            new RegExp(`^taff-${scope}-A3 _ 觀測-\\d{4}-\\d{2}-\\d{2}-`),
          );
        const bytes = Buffer.from(image.data, "base64");
        const png =
          scope === "timeline"
            ? validatePng(bytes, metadata.contentHash)
            : { digest: sha256(bytes), height: bytes.readUInt32BE(20) };
        const added = (await audit(memberId))
          .filter(({ id }) => !before.has(id))
          .map(({ id: _, ...entry }) => entry);
        expect(added).toEqual([
          {
            actor_id: memberId,
            workspace_id: workspace.id,
            resource_id: project.id,
            action: "view.export",
            trace_id: null,
            details: {
              scope,
              locale: locale ?? "zh-HK",
              contentHash: metadata.contentHash,
              projectCount: 1,
              finance: false,
              channel: "mcp",
            },
          },
        ]);
        return { metadata, png, text: text.text };
      }

      const legacyMinute = await stableWindow();
      const legacyNode = await image(
        node,
        bearer,
        agent.id,
        legacy,
        "timeline",
      );
      const legacyFront = await image(
        front,
        bearer,
        agent.id,
        legacy,
        "timeline",
      );
      expect(minute()).toBe(legacyMinute);
      expect(legacyFront).toEqual(legacyNode);
      const modernMinute = await stableWindow();
      const modernNode = await image(
        node,
        bearer,
        agent.id,
        mcpProtocol,
        "timeline",
        "en",
      );
      const modernFront = await image(
        front,
        bearer,
        agent.id,
        mcpProtocol,
        "timeline",
        "en",
      );
      expect(minute()).toBe(modernMinute);
      expect(modernFront).toEqual(modernNode);

      const forwardedMinute = await stableWindow();
      const directProject = await image(
        node,
        bearer,
        agent.id,
        mcpProtocol,
        "project",
      );
      const forwardedProject = await image(
        front,
        bearer,
        agent.id,
        mcpProtocol,
        "project",
      );
      expect(minute()).toBe(forwardedMinute);
      expect(forwardedProject).toEqual(directProject);
      expect(forwardedProject.png.height).toBeGreaterThan(0);

      const phaseA = randomUUID();
      const phaseB = randomUUID();
      await connection.client.begin(async (sql) => {
        await sql`select set_config('taff.actor_id', ${user.id}, true)`;
        await sql`insert into project_phases (id, workspace_id, project_id, name, position, start_date, end_date)
          values (${phaseA}, ${workspace.id}, ${project.id}, 'Saved first', 0, '2099-01-02', '2099-01-03'),
                 (${phaseB}, ${workspace.id}, ${project.id}, 'Saved second', 1, '2099-01-01', '2099-01-01')`;
      });
      const withPhases = await image(
        front,
        bearer,
        agent.id,
        mcpProtocol,
        "timeline",
        "en",
      );
      expect(withPhases.metadata.contentHash).not.toBe(
        modernFront.metadata.contentHash,
      );
      expect(withPhases.png.height).toBeGreaterThan(modernFront.png.height);
      expect(withPhases.png.digest).not.toBe(modernFront.png.digest);
      const afterPhasesNode = await image(
        node,
        bearer,
        agent.id,
        mcpProtocol,
        "timeline",
        "en",
      );
      expect(afterPhasesNode.metadata).toEqual(modernNode.metadata);
      await connection.client.begin(async (sql) => {
        await sql`select set_config('taff.actor_id', ${user.id}, true)`;
        await sql`update project_phases set position = 2 where id = ${phaseA}`;
        await sql`update project_phases set position = 0 where id = ${phaseB}`;
        await sql`update project_phases set position = 1 where id = ${phaseA}`;
      });
      const reordered = await image(
        front,
        bearer,
        agent.id,
        mcpProtocol,
        "timeline",
        "en",
      );
      expect(reordered.metadata.contentHash).not.toBe(
        withPhases.metadata.contentHash,
      );
      expect(reordered.png.height).toBe(withPhases.png.height);
      expect(reordered.png.digest).not.toBe(withPhases.png.digest);

      async function denied(
        target: string,
        issued: typeof bearer,
        reason: "forbidden" | "rate_limited",
      ) {
        const before = await audit(quotaAgent.id);
        const { result, envelope } = await call(
          target,
          issued.token,
          mcpProtocol,
          timeline,
        );
        expect(result).toEqual({
          ...envelope,
          isError: true,
          content: [{ type: "text", text: reason }],
        });
        expect(await audit(quotaAgent.id)).toHaveLength(before.length);
      }

      for (const scope of both) {
        const limited = await token(quotaAgent.id, [scope]);
        await denied(node, limited, "forbidden");
        await denied(front, limited, "forbidden");
      }
      const [nodeToken, rustToken] = await Promise.all([
        token(quotaAgent.id),
        token(quotaAgent.id),
      ]);
      const window = await stableWindow();
      const bucket = `mcp:rl:view-export:${sha256(quotaAgent.id)}:${window}`;
      await redis.set(bucket, "9", "EX", 70);
      await image(node, nodeToken, quotaAgent.id, legacy, "timeline");
      expect(await redis.get(bucket)).toBe("10");
      await denied(front, rustToken, "rate_limited");
      await denied(node, nodeToken, "rate_limited");
      expect(await redis.get(bucket)).toBe("12");
      const ttl = await redis.ttl(bucket);
      expect(ttl).toBeGreaterThan(0);
      expect(ttl).toBeLessThanOrEqual(70);
      expect(minute()).toBe(window);
    } finally {
      redis.disconnect();
      await Promise.all([core.close(), connection.close()]);
    }
  }, 35_000);
});
