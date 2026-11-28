import { expect, test, vi } from "vitest";
import { compareSmoke, mcpRecorder } from "./mcp-wire.mts";
import { mcpProtocol } from "./wire.mts";

const origin = "http://127.0.0.1:3011";
const hashKey = Buffer.alloc(32, 1);
const payload = (result: Record<string, unknown>, id = 44) =>
  Response.json({ jsonrpc: "2.0", id, result });
const request = (name?: string) => ({
  method: "POST",
  headers: {
    "content-type": "application/json",
    authorization: "Bearer fixture-auth-value",
  },
  body: JSON.stringify(
    name
      ? {
          jsonrpc: "2.0",
          id: 44,
          method: "tools/call",
          params: { name, arguments: {} },
        }
      : { jsonrpc: "2.0", id: 44, method: "tools/list" },
  ),
});

test("MCP capture upgrades wire requests in memory and projects response values", async () => {
  const fixtureId = "00000000-0000-4000-8000-000000000001";
  const opaque = "fixture-credential-value";
  const send = vi.fn<typeof fetch>().mockImplementation(async (input) => {
    expect(input).toBeInstanceOf(Request);
    const wire = input as Request;
    expect(wire.headers.get("mcp-protocol-version")).toBe(mcpProtocol);
    expect(wire.headers.get("mcp-method")).toBe("tools/call");
    expect(wire.headers.get("mcp-name")).toBe("context.get");
    const body = await wire.json();
    expect(body.params._meta["io.modelcontextprotocol/protocolVersion"]).toBe(
      mcpProtocol,
    );
    return payload({
      structuredContent: {
        id: fixtureId,
        note: "ordinary note",
        access_token: opaque,
      },
    });
  });
  const recorder = mcpRecorder("modern", [origin], hashKey, send);
  await recorder.observe(origin + "/mcp", request("context.get"));
  expect(recorder.seen).toMatchObject([
    { protocol: "modern", kind: "read", status: 200, tool: "context.get" },
  ]);
  const serialized = JSON.stringify(recorder.seen);
  for (const raw of [
    "fixture-auth-value",
    opaque,
    fixtureId,
    "ordinary note",
    "access_token",
  ])
    expect(serialized).not.toContain(raw);
  await expect(
    recorder.observe("https://example.invalid/mcp", request()),
  ).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(1);
});

test("MCP parity keeps stable read data, preserves write shape and validates RPC IDs", async () => {
  async function capture(note: string, id: string, version: unknown) {
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(payload({ tools: [{ name: "context.get" }] }))
      .mockResolvedValueOnce(
        payload({
          structuredContent: { id, note, now: "2026-11-28T12:00:00Z" },
        }),
      )
      .mockResolvedValueOnce(payload({ structuredContent: { id, version } }));
    const recorder = mcpRecorder("legacy", [origin], hashKey, send);
    for (const tool of [undefined, "context.get", "tasks.create"])
      await recorder.observe(origin + "/mcp", request(tool));
    return recorder.seen;
  }
  const idA = "00000000-0000-4000-8000-000000000001";
  const idB = "00000000-0000-4000-8000-000000000002";
  const baseline = await capture("value A", idA, 7);
  const same = await capture("value A", idB, 11);
  expect(compareSmoke("legacy", baseline, same).mismatches).toEqual([]);
  const changed = await capture("value B", idB, "11");
  expect(compareSmoke("legacy", baseline, changed).mismatches).toEqual([
    {
      exchange: 2,
      tool: "context.get",
      pointers: ["/body/result/structuredContent/note"],
    },
    {
      exchange: 3,
      tool: "tasks.create",
      pointers: ["/body/result/structuredContent/version"],
    },
  ]);
  const wrong = mcpRecorder(
    "legacy",
    [origin],
    hashKey,
    vi.fn<typeof fetch>().mockResolvedValue(payload({}, 45)),
  );
  await expect(wrong.observe(origin + "/mcp", request())).rejects.toThrow(
    "MCP response ID",
  );
});
