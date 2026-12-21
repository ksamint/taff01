// REST paths that only the Rust API serves (ADR 0032). In production
// deploy/Caddyfile sends them to api-rs. Local dev, e2e and the release stack
// send them to API_RS_INTERNAL_URL through these rewrites, so a browser sees
// the same split as in production. scripts/rust-routes.test.ts keeps this list
// in step with the Caddyfile and with the routes the Rust API declares.
export const RUST_PATH_PREFIXES = [
  "/api/admin/audit-map",
  "/api/agent-memory",
  "/api/agent-operations",
  "/api/run-reviews",
  "/api/appetites",
  "/api/baselines",
  "/api/capacity",
  "/api/collections",
  "/api/costs",
  "/api/cycles",
  "/api/dashboards",
  "/api/fields",
  "/api/goals",
  "/api/hill-points",
  "/api/member-rates",
  "/api/organization-settings",
  "/api/project-phases",
  "/api/project-updates",
  "/api/scenarios",
  "/api/task-criteria",
  "/api/task-links",
  "/api/teams",
  "/api/time-entries",
  "/api/timelines",
  "/api/workflow-states",
] as const;

export function isRustPath(pathname: string): boolean {
  if (/^\/api\/tasks\/[^/]+\/execution-policy$/.test(pathname)) return true;
  return RUST_PATH_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

/** Next rewrites for the Rust-only paths; none without a Rust API origin. */
export function rustRewrites(
  origin: string | undefined,
): { source: string; destination: string }[] {
  if (!origin) return [];
  const base = new URL(origin).origin;
  const taskPolicy = "/api/tasks/:id/execution-policy";
  return [
    { source: taskPolicy, destination: base + taskPolicy },
    ...RUST_PATH_PREFIXES.flatMap((prefix) => [
      { source: prefix, destination: `${base}${prefix}` },
      { source: `${prefix}/:path+`, destination: `${base}${prefix}/:path+` },
    ]),
  ];
}

/** The Rust MCP front proxies existing tools to Node. Keep OAuth on Node. */
export function mcpRewrites(api: string, rust: string | undefined) {
  const base = new URL(rust || api).origin;
  return ["/mcp", "/mcp/:path+"].map((source) => ({
    source,
    destination: base + source,
  }));
}

/** Keep the catch-all after the Rust-only resources. OAuth remains on Node. */
export function webRewrites(api: string, rust: string | undefined) {
  const node = new URL(api).origin;
  return [
    ...rustRewrites(rust),
    { source: "/api/:path*", destination: node + "/api/:path*" },
    ...mcpRewrites(node, rust),
    ...[
      "/.well-known/oauth-protected-resource/:path*",
      "/.well-known/oauth-protected-resource",
      "/.well-known/oauth-authorization-server",
    ].map((source) => ({ source, destination: node + source })),
  ];
}

/** Check the actual ordered rules baked into the Next production build. */
export function matchesWebRewrites(
  manifest: {
    rewrites?: { afterFiles?: { source: string; destination: string }[] };
  },
  api: string,
  rust: string | undefined,
) {
  const actual = manifest.rewrites?.afterFiles;
  const expected = webRewrites(api, rust);
  return (
    actual?.length === expected.length &&
    expected.every(
      ({ source, destination }, i) =>
        actual[i]?.source === source && actual[i]?.destination === destination,
    )
  );
}
