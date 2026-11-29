// Runs the Rust API (backend/crates/taff-api) next to the Node API for local
// dev, e2e and the release stack, as compose.prod.yaml runs api-rs. Set
// API_RS_INTERNAL_URL (for example http://127.0.0.1:3003) to enable it.
// No import.meta here: Playwright loads its config, which imports this file,
// as CommonJS. Callers pass the backend directory.
import path from "node:path";

export const rustApiBinary = (backendDir: string) =>
  path.join(backendDir, "target/release/taff-api");
const target = ["--release", "--locked", "-p", "taff-api"];
export const rustApiBuild = ["build", ...target];
export const rustApiRun = ["run", ...target];

/** The variables api-rs reads beyond DATABASE_URL, AUTH_*, REDIS_URL and TOKEN_PEPPER. */
export function rustApiEnv(
  rustUrl: string,
  nodeApiUrl: string,
): Record<string, string> {
  const url = new URL(rustUrl);
  if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname))
    throw new Error("API_RS_INTERNAL_URL must be a loopback origin");
  return {
    API_RS_HOST: url.hostname === "localhost" ? "127.0.0.1" : url.hostname,
    API_RS_PORT: url.port || "3003",
    MCP_UPSTREAM_URL: new URL(nodeApiUrl).origin,
  };
}

/** process.env without unset entries, for APIs that want Record<string, string>. */
export function definedEnv(
  extra: Record<string, string> = {},
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env))
    if (value !== undefined) env[key] = value;
  return { ...env, ...extra };
}
