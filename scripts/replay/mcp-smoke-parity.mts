import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createRequire } from "node:module";
import { setTimeout as sleep } from "node:timers/promises";
import { runMcpSmoke } from "../../apps/api/scripts/mcp-smoke.mts";
import { createApp } from "../../apps/api/src/app";
import type { RateLimiter } from "../../apps/api/src/rate-limit";
import { createCore } from "../../packages/core/src/index";
import { seedDemo } from "../../packages/core/src/seed";
import { connectDatabase } from "../../packages/db/src/index";
import { migrateDatabase } from "../../packages/db/src/migrate";
import { compareSmoke, type Era, mcpRecorder } from "./mcp-wire.mts";
import { localUrl } from "./wire.mts";

const apiRequire = createRequire(
  new URL("../../apps/api/package.json", import.meta.url),
);
const pino = apiRequire(
  "pino",
) as typeof import("../../apps/api/node_modules/pino");
const { serve } = apiRequire(
  "@hono/node-server",
) as typeof import("../../apps/api/node_modules/@hono/node-server");
const logger = pino({ enabled: false });
const rateLimit = 60;
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X4RwAAAAASUVORK5CYII=",
  "base64",
);
let stage = "validating inputs";

function databaseUrl() {
  const url = URL.parse(process.env.TEST_DATABASE_URL ?? "");
  assert(
    url &&
      ["postgres:", "postgresql:"].includes(url.protocol) &&
      ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) &&
      /^\/[a-z0-9_]+_test$/.test(url.pathname) &&
      !url.search &&
      !url.hash,
    "TEST_DATABASE_URL must be a loopback _test database",
  );
  return url;
}

function fixedWindow(limit: number): RateLimiter {
  const counts = new Map<string, number>();
  return {
    limit,
    async hit(key) {
      const count = (counts.get(key) ?? 0) + 1;
      counts.set(key, count);
      return { count, allowed: count <= limit };
    },
    async close() {},
  };
}

async function listen(
  port: number,
  handle: (request: Request) => Response | Promise<Response>,
) {
  const server = serve({ port, hostname: "127.0.0.1", fetch: handle });
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address !== "string");
  return {
    origin: new URL(`http://127.0.0.1:${address.port}`),
    close: () => new Promise<void>((done) => server.close(() => done())),
  };
}

async function main(nodePort: number, frontArg?: string) {
  const rootDb = databaseUrl();
  const front = frontArg ? localUrl(frontArg) : undefined;
  if (front) {
    assert(
      nodePort > 0 && front.pathname === "/" && !front.search && !front.hash,
    );
  }

  const handshake = randomUUID();
  let dispatch: (request: Request) => Response | Promise<Response> = () =>
    new Response(null, { status: 503 });
  const node = await listen(nodePort, (request) =>
    request.method === "GET" &&
    new URL(request.url).pathname === "/mcp" &&
    request.headers.get("x-taff-replay-fixture") === handshake
      ? new Response(null, {
          status: 204,
          headers: { "x-taff-replay-fixture": handshake },
        })
      : dispatch(request),
  );
  let proxy: Awaited<ReturnType<typeof listen>> | undefined;
  const admin = connectDatabase(rootDb.href);
  const prefix = `taff_r05b_${randomUUID().replaceAll("-", "")}`;
  const seedName = `${prefix}_seed_test`;
  const runName = `${prefix}_run_test`;
  let seeded = false;
  const address = (name: string) => {
    const url = new URL(rootDb);
    url.pathname = `/${name}`;
    return url.href;
  };
  try {
    stage = "checking loopback front ownership";
    if (!front) {
      proxy = await listen(0, async (request) => {
        const url = new URL(request.url);
        if (url.pathname !== "/mcp") return new Response(null, { status: 404 });
        const headers = new Headers(request.headers);
        headers.delete("host");
        headers.delete("connection");
        return fetch(new URL(url.pathname + url.search, node.origin), {
          method: request.method,
          headers,
          body:
            request.method === "POST" ? await request.arrayBuffer() : undefined,
          redirect: "manual",
        });
      });
    }
    const candidate = front ?? proxy!.origin;
    assert.notEqual(candidate.origin, node.origin.origin);
    const probe = await fetch(new URL("/mcp", candidate), {
      headers: { "x-taff-replay-fixture": handshake },
      signal: AbortSignal.timeout(3000),
      redirect: "manual",
    });
    const reachedFixture =
      probe.headers.get("x-taff-replay-fixture") === handshake;
    stage = `checking loopback front ownership (HTTP ${probe.status}, reached local fixture: ${reachedFixture})`;
    assert.equal(probe.status, 204);
    assert(reachedFixture);

    stage = "creating the disposable smoke seed";
    const fixtureTime = Date.now();
    const credentials = {
      authUrl: node.origin.origin,
      authSecret: randomBytes(32).toString("hex"),
      tokenPepper: randomBytes(32).toString("hex"),
      password: randomBytes(16).toString("hex"),
      summaryClock: () => new Date(fixtureTime),
    };
    await admin.client`create database ${admin.client(seedName)} template template0`;
    seeded = true;
    await migrateDatabase(address(seedName));
    const { email } = await seedDemo({
      databaseUrl: address(seedName),
      seedDate: new Date(fixtureTime).toISOString().slice(0, 10),
      ...credentials,
    });
    const comparisonKey = randomBytes(32);
    const origins = [node.origin.origin, candidate.origin] as const;

    async function run(era: Era, throughFront: boolean) {
      const label = `${era} ${throughFront ? "front" : "direct"}`;
      stage = `cloning the fixture for ${label}`;
      await admin.client`create database ${admin.client(runName)} template ${admin.client(seedName)}`;
      const databaseUrl = address(runName);
      let core: ReturnType<typeof createCore> | undefined;
      try {
        core = createCore({ ...credentials, databaseUrl });
        const app = createApp(
          core,
          node.origin.origin,
          logger,
          fixedWindow(rateLimit),
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          {
            exportRateLimiter: fixedWindow(10),
            renderUrl: node.origin.origin,
            renderFetch: async () => {
              await sleep(1100);
              return new Response(new Uint8Array(png), {
                headers: { "content-type": "image/png" },
              });
            },
          },
        );
        dispatch = app.fetch;
        const recorder = mcpRecorder(era, origins, comparisonKey);
        let checks = 0;
        stage = `running ${label} smoke`;
        await runMcpSmoke(
          {
            ...credentials,
            databaseUrl,
            apiOrigin: node.origin,
            mcpOrigin: throughFront ? candidate : undefined,
            demoEmail: email,
            fixtureTime,
            rateLimit,
            fetch: recorder.observe,
          },
          (name, condition) => {
            stage = `${label} smoke after check ${checks}`;
            assert(condition, name);
            checks++;
          },
        );
        return { checks, records: recorder.seen };
      } finally {
        dispatch = () => new Response(null, { status: 503 });
        await core?.close();
        await admin.client`drop database ${admin.client(runName)}`;
      }
    }

    const failures: Era[] = [];
    for (const era of ["legacy", "modern"] as const) {
      const direct = await run(era, false);
      const routed = await run(era, true);
      stage = `comparing ${era} smoke exchanges`;
      assert.equal(direct.checks, routed.checks);
      const result = compareSmoke(era, direct.records, routed.records);
      console.log(
        JSON.stringify({ smokeChecks: direct.checks, ...result }, null, 2),
      );
      if (result.missingReads.length || result.mismatches.length)
        failures.push(era);
    }
    if (failures.length) process.exitCode = 1;
  } finally {
    try {
      if (seeded) await admin.client`drop database ${admin.client(seedName)}`;
    } finally {
      await Promise.all([proxy?.close(), node.close(), admin.close()]);
    }
  }
}

try {
  const [port, front, ...extra] = process.argv.slice(2);
  const nodePort = port === undefined ? 0 : Number(port);
  assert(
    extra.length === 0 &&
      Number.isInteger(nodePort) &&
      nodePort >= 0 &&
      nodePort <= 65535,
  );
  await main(nodePort, front);
} catch {
  console.error(`MCP smoke replay failed while ${stage}.`);
  process.exitCode = 1;
}
