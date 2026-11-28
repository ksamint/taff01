import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { MCP_READ_ONLY_TOOLS } from "../../apps/api/scripts/mcp-round-trip";
import { differences, normalize } from "./compare.mts";
import { type Json, mcpProtocol, mcpTools, responseBody } from "./wire.mts";

export type Era = "legacy" | "modern";
type Mode = "catalog" | "read" | "write";
type Packet = {
  protocol: Era;
  kind: Mode;
  tool: string | null;
  status: number;
  media: string | null;
  challenge: string | null;
  body: Json;
};

const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const readOnly = new Set<string>(MCP_READ_ONLY_TOOLS);
const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const instant =
  /^\d{4}-\d{2}-\d{2}T\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/;
const liveTimes = new Set([
  "now",
  "generatedAt",
  "createdAt",
  "updatedAt",
  "startedAt",
  "endedAt",
  "finishedAt",
  "completedAt",
  "archivedAt",
  "decidedAt",
  "at",
]);
const secret = /token|secret|password|cookie|authorization|verifier|signature/i;
const writeStatus = new Set([
  "jsonrpc",
  "isError",
  "resultType",
  "type",
  "code",
  "mimeType",
  "status",
]);

export function mcpRecorder(
  mode: Era,
  origins: readonly string[],
  key: Buffer,
  send: typeof fetch = fetch,
) {
  const seen: Packet[] = [];
  const aliases = new Map<string, number>();
  const digest = (value: string) =>
    createHmac("sha256", key).update(value).digest("hex");
  function alias(value: string) {
    return value.replace(uuid, (id) => {
      const normalized = id.toLowerCase();
      if (!aliases.has(normalized)) aliases.set(normalized, aliases.size + 1);
      return `{id-${aliases.get(normalized)}}`;
    });
  }

  function project(
    value: unknown,
    kind: Mode,
    field = "",
    tool?: string,
  ): Json {
    if (value === null) return null;
    if (typeof value === "string") {
      if (field === "text" && /^[\[{]/.test(value)) {
        let payload: unknown;
        try {
          payload = JSON.parse(value);
        } catch {
          // Other MCP text is a plain string.
        }
        if (payload && typeof payload === "object")
          return { structuredText: project(payload, kind, "", tool) };
      }
      if (secret.test(field)) return "{redacted}";
      if (
        kind === "write" &&
        !writeStatus.has(field) &&
        !(
          field === "text" &&
          /^(forbidden|conflict|invalid_input|not_found|internal_error)$/.test(
            value,
          )
        )
      )
        return "{string}";
      if (kind === "read" && liveTimes.has(field) && instant.test(value))
        return "{fixture-time}";
      if (
        tool === "views.image" &&
        field === "contentHash" &&
        /^[a-f0-9]{64}$/.test(value)
      )
        return "{fixture-content-hash}";
      const stable =
        tool === "views.image" && field === "fileName"
          ? value.replace(/-[a-f0-9]{8}\.png$/, "-{fixture-content-hash}.png")
          : value;
      return digest(
        origins.reduce(
          (text, origin) => text.replaceAll(origin, "{fixture-origin}"),
          alias(normalize(stable) as string),
        ),
      );
    }
    if (typeof value === "number" || typeof value === "boolean") {
      if (tool === "runs.get" && (field === "durationMs" || field === "wallMs"))
        return "{fixture-duration}";
      if (kind !== "write" || writeStatus.has(field)) return value;
      return typeof value === "number" ? "{number}" : "{boolean}";
    }
    if (Array.isArray(value)) {
      const rows = value.map((item) => project(item, kind, field, tool));
      // Graph edge keys are sorted using generated task IDs in the service.
      if (tool === "relations.get" && field === "edges")
        rows.sort((left, right) =>
          String(object(left).key).localeCompare(String(object(right).key)),
        );
      return rows;
    }
    if (value && typeof value === "object")
      return Object.fromEntries(
        Object.entries(object(value))
          .sort(([left], [right]) => left.localeCompare(right))
          .map(([name, item]) => {
            const safeName =
              /^[A-Za-z][A-Za-z0-9_.:-]{0,39}$/.test(name) && !secret.test(name)
                ? name
                : `field-${digest(alias(name)).slice(0, 16)}`;
            return [safeName, project(item, kind, name, tool)];
          }),
      );
    throw new Error("invalid MCP JSON");
  }

  async function observe(input: string | URL, init?: RequestInit) {
    const url = new URL(input);
    assert(
      origins.includes(url.origin),
      "MCP fixture attempted an external request",
    );
    const request = new Request(url, { ...init, redirect: "manual" });
    if (url.pathname !== "/mcp" || request.method !== "POST")
      return send(request);
    const envelope = object(await request.clone().json());
    const method = envelope.method;
    if (method !== "tools/list" && method !== "tools/call")
      return send(request);
    const params = object(envelope.params);
    const tool = method === "tools/call" ? params.name : null;
    assert(tool === null || (typeof tool === "string" && mcpTools.has(tool)));
    const kind =
      tool === null ? "catalog" : readOnly.has(tool) ? "read" : "write";
    const alreadyModern =
      request.headers.get("mcp-protocol-version") === mcpProtocol;
    const modern = mode === "modern" || alreadyModern;
    const protocol: Era = modern ? "modern" : "legacy";
    let forwarded = request;
    if (modern && !alreadyModern) {
      const headers = new Headers(request.headers);
      headers.set("MCP-Protocol-Version", mcpProtocol);
      headers.set("Mcp-Method", method);
      if (tool) headers.set("Mcp-Name", tool);
      forwarded = new Request(url, {
        method: "POST",
        headers,
        signal: request.signal,
        redirect: "manual",
        body: JSON.stringify({
          ...envelope,
          params: {
            ...params,
            _meta: {
              ...object(params._meta),
              "io.modelcontextprotocol/protocolVersion": mcpProtocol,
              "io.modelcontextprotocol/clientInfo": {
                name: "taff-smoke",
                version: "0.1.0",
              },
              "io.modelcontextprotocol/clientCapabilities": {},
            },
          },
        }),
      });
    }
    const response = await send(forwarded);
    const payload = await responseBody(response.clone());
    assert(payload && typeof payload === "object" && !Array.isArray(payload));
    const body = object(payload);
    if (body.jsonrpc === "2.0") {
      assert.equal(
        body.id,
        envelope.id,
        "MCP response ID differs from its request",
      );
      body.id = "{rpc-id}";
    }
    const media = response.headers.get("content-type");
    const challenge = response.headers.get("www-authenticate");
    seen.push({
      protocol,
      kind,
      tool,
      status: response.status,
      media: media ? digest(media) : null,
      challenge: challenge ? digest(challenge) : null,
      body: project(body, kind, "", tool ?? undefined),
    });
    return response;
  }

  return { observe, seen };
}

export function compareSmoke(era: Era, expected: Packet[], actual: Packet[]) {
  const mismatches: {
    exchange: number;
    tool: string | null;
    pointers: string[];
  }[] = [];
  for (
    let index = 0;
    index < Math.max(expected.length, actual.length);
    index++
  ) {
    const left = expected[index];
    const right = actual[index];
    const pointers = differences(
      (left ?? null) as Json,
      (right ?? null) as Json,
    );
    if (pointers.length)
      mismatches.push({
        exchange: index + 1,
        tool: left?.tool ?? right?.tool ?? null,
        pointers,
      });
  }
  const counts = { catalog: 0, read: 0, write: 0 };
  const tools = new Set<string>();
  for (const packet of expected) {
    counts[packet.kind]++;
    if (packet.protocol === era && packet.kind === "read" && packet.tool)
      tools.add(packet.tool);
  }
  assert(
    counts.read &&
      counts.write &&
      expected.some(
        (packet) =>
          packet.protocol === era &&
          packet.kind === "catalog" &&
          packet.status === 200,
      ),
    "MCP replay coverage is empty",
  );
  return {
    era,
    exchanges: expected.length,
    ...counts,
    readTools: tools.size,
    missingReads: MCP_READ_ONLY_TOOLS.filter((tool) => !tools.has(tool)),
    mismatches,
  };
}
