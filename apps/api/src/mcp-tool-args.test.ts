import { readFileSync } from "node:fs";
import { mcpRustReadNames, mcpRustReads } from "@taff/schemas/mcp-rust-reads";
import { describe, expect, it } from "vitest";
import { strictObject } from "zod/mini";
import { toJSONSchema } from "zod/v4/core";
import apiPackage from "../package.json";
import { MCP_FRONT_TOOLS, MCP_TOOLS } from "../scripts/mcp-round-trip";
import { READ_ONLY } from "./mcp-annotations";
import { MCP_TOOL_ARGS } from "./mcp-tool-args";

describe("MCP tool argument map", () => {
  it("lists exactly the tools the round trip exercises", () => {
    expect(Object.keys(MCP_TOOL_ARGS).sort()).toEqual([...MCP_TOOLS].sort());
  });

  it("publishes current argument schemas for every registered tool", () => {
    const published = JSON.parse(
      readFileSync(
        new URL(
          "../../../packages/schemas/generated/mcp-tools.json",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    expect(published).toEqual(
      Object.fromEntries(
        Object.entries({
          ...MCP_TOOL_ARGS,
          ...Object.fromEntries(
            mcpRustReadNames.map((name) => [name, mcpRustReads[name].args]),
          ),
        }).map(([name, schema]) => [
          name,
          toJSONSchema(schema, { target: "draft-7", io: "input" }),
        ]),
      ),
    );
    expect(Object.keys(published).sort()).toEqual(MCP_FRONT_TOOLS);
  });

  it("publishes exactly the Rust read tools with their shared result types", () => {
    const catalog = JSON.parse(
      readFileSync(
        new URL(
          "../../../packages/schemas/generated/mcp-rust-reads.json",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    expect(catalog.serverInfo).toEqual({
      name: "taff",
      version: apiPackage.version,
    });
    expect(catalog.tools.map(({ name }: { name: string }) => name)).toEqual(
      [...mcpRustReadNames].sort(),
    );
    const resource = "00000000-0000-4000-8000-000000000001";
    for (const name of mcpRustReadNames) {
      const { args, result, title, description } = mcpRustReads[name];
      // Organization-scoped reads (agents.memory.list, plan 0006 G1;
      // teams.list, plan 0005 W1) take only an optional workspaceId; a
      // team's cycles (cycles.list, plan 0005 T3) take its teamId.
      const key = name.startsWith("tasks.")
        ? "taskId"
        : name.startsWith("projects.")
          ? "projectId"
          : name.startsWith("cycles.")
            ? "teamId"
            : null;
      const input = key ? { [key]: resource } : {};
      expect(args.safeParse(input).success).toBe(true);
      expect(args.safeParse({ ...input, workspaceId: resource }).success).toBe(
        true,
      );
      for (const invalid of [
        ...(key ? [{}, { [key]: "invalid-id" }] : [{ projectId: resource }]),
        { ...input, view: "extra" },
        { ...input, workspaceId: null },
        { ...input, workspaceId: "invalid-id" },
      ])
        expect(args.safeParse(invalid).success).toBe(false);
      const { $schema: _draft, ...inputSchema } = toJSONSchema(args, {
        target: "draft-7",
        io: "input",
      });
      expect(catalog.tools).toContainEqual({
        name,
        title,
        description,
        inputSchema,
        annotations: READ_ONLY,
        outputSchema: toJSONSchema(strictObject({ result }), {
          target: "draft-7",
          io: "output",
        }),
      });
    }
  });
});
