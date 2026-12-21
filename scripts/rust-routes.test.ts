import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import { agentContracts } from "../apps/api/scripts/agent-contracts.ts";
import {
  isRustPath,
  matchesWebRewrites,
  mcpRewrites,
  RUST_PATH_PREFIXES,
  rustRewrites,
  webRewrites,
} from "../apps/web/rust-routes.ts";
import { repoRoot, routes } from "./architecture/inventory.ts";
import { rustApiEnv } from "./rust-api.ts";

it("checks the production manifest against both service origins and rule order", () => {
  const api = "http://127.0.0.1:3001",
    rust = "http://127.0.0.1:3003";
  for (const target of [undefined, rust]) {
    const afterFiles = webRewrites(api, target);
    const built = { rewrites: { afterFiles } };
    expect(matchesWebRewrites(built, api, target)).toBe(true);
    expect(matchesWebRewrites(built, api, target ? undefined : rust)).toBe(
      false,
    );
    expect(matchesWebRewrites(built, rust, target)).toBe(false);
    const discovery = afterFiles.find(
      (rule) => rule.source === "/.well-known/oauth-authorization-server",
    )!;
    expect(discovery.destination).toBe(api + discovery.source);
    afterFiles.reverse();
    expect(matchesWebRewrites(built, api, target)).toBe(false);
  }
});

// Spec docs/spec/tooling.md TT-12: local dev, e2e and the release stack send
// the Rust-only paths to the Rust API, as deploy/Caddyfile does.
const caddy = readFileSync(path.join(repoRoot, "deploy/Caddyfile"), "utf8");

/** Plain path matchers of every Caddy handle that proxies to api-rs. */
function caddyRustPaths(): string[] {
  const named = new Map<string, string[]>();
  for (const [, name, paths] of caddy.matchAll(/^\s*@(\w+) path (.+)$/gm))
    named.set(name!, paths!.trim().split(/\s+/));
  const found: string[] = [];
  for (const [, matcher, body] of caddy.matchAll(
    /^\s*handle (\S+) \{\n([^}]*)\}/gm,
  )) {
    if (!body!.includes("reverse_proxy taff-api-rs:")) continue;
    if (matcher!.startsWith("@"))
      found.push(...(named.get(matcher!.slice(1)) ?? []));
    else found.push(matcher!);
  }
  return found.map((value) => value.replace(/\/\*$/, ""));
}

it("covers every plain /api path Caddy sends to the Rust API", () => {
  const paths = caddyRustPaths().filter((value) => value.startsWith("/api/"));
  expect(paths.length).toBeGreaterThan(0);
  for (const value of paths) expect(isRustPath(value), value).toBe(true);
  // No stale entry: every prefix is one Caddy really sends to api-rs.
  for (const prefix of RUST_PATH_PREFIXES)
    expect(
      paths.some((value) => value === prefix || value.startsWith(`${prefix}/`)),
      prefix,
    ).toBe(true);
});

it("covers every route only the Rust API declares", () => {
  const normalize = (value: string) => value.replace(/\{\*?(\w+)\}/g, ":$1");
  const all = routes();
  const node = new Set(
    all
      .filter((route) => !route.file.startsWith("backend/"))
      .map((route) => `${route.method} ${route.path}`),
  );
  const rustOnly = all
    .filter((route) => route.file.startsWith("backend/"))
    .map((route) => ({ ...route, path: normalize(route.path) }))
    .filter((route) => !node.has(`${route.method} ${route.path}`))
    // MCP is shared between both adapters and checked separately.
    .filter((route) => route.path.startsWith("/api/"));
  expect(rustOnly.length).toBeGreaterThan(0);
  for (const route of rustOnly)
    expect(isRustPath(route.path), `${route.method} ${route.path}`).toBe(true);
});

it("rewrites the Rust-only paths only when a Rust API is configured", () => {
  expect(rustRewrites(undefined)).toEqual([]);
  const rewrites = rustRewrites("http://127.0.0.1:3003/");
  expect(rewrites).toContainEqual({
    source: "/api/project-phases",
    destination: "http://127.0.0.1:3003/api/project-phases",
  });
  expect(rewrites).toContainEqual({
    source: "/api/costs/:path+",
    destination: "http://127.0.0.1:3003/api/costs/:path+",
  });
  expect(rewrites).toContainEqual({
    source: "/api/tasks/:id/execution-policy",
    destination: "http://127.0.0.1:3003/api/tasks/:id/execution-policy",
  });
  expect(caddy).toContain(
    "@taskExecutionPolicy path_regexp ^/api/tasks/[^/]+/execution-policy$",
  );
  expect(isRustPath("/api/tasks/a/execution-policy")).toBe(true);
  expect(isRustPath("/api/tasks/a")).toBe(false);
  expect(isRustPath("/api/tasks/a/review")).toBe(false);
  expect(isRustPath("/api/tasks/a/execution-policy/private")).toBe(false);
  expect(isRustPath("/api/projects")).toBe(false);
  expect(isRustPath("/api/costsheet")).toBe(false);
});

it("runs the Rust API on loopback only", () => {
  expect(rustApiEnv("http://127.0.0.1:3003", "http://127.0.0.1:3001/")).toEqual(
    {
      API_RS_HOST: "127.0.0.1",
      API_RS_PORT: "3003",
      MCP_UPSTREAM_URL: "http://127.0.0.1:3001",
    },
  );
  expect(() =>
    rustApiEnv("http://10.0.0.5:3003", "http://127.0.0.1:3001"),
  ).toThrow();
});

it("routes MCP and subpaths through Rust whenever configured", () => {
  const api = "http://127.0.0.1:3001",
    rust = "http://127.0.0.1:3003";
  for (const base of [undefined, rust]) {
    expect(mcpRewrites(api, base)).toEqual(
      ["/mcp", "/mcp/:path+"].map((source) => ({
        source,
        destination: (base ?? api) + source,
      })),
    );
  }
});

it("publishes the Rust Agent route inputs and responses from Zod", () => {
  const keys = routes()
    .filter(
      (r) =>
        r.file.startsWith("backend/") &&
        /^\/api\/(agent-operations|agent-memory\/proposals|run-reviews|tasks\/[^/]+\/execution-policy)(\/|$)/.test(
          r.path,
        ),
    )
    .map((r) => r.method + " " + r.path.replace(/\{(\w+)\}/g, ":$1"))
    .sort();
  const schemas = agentContracts();
  expect(Object.keys(schemas).sort()).toEqual(keys);
  expect(
    JSON.parse(
      readFileSync(
        path.join(repoRoot, "packages/schemas/generated/agent-operations.json"),
        "utf8",
      ),
    ),
  ).toEqual(schemas);
});
