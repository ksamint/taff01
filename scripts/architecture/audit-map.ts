// Builds the audit map that the system-admin audit panel shows
// (spec architecture-tooling.md TT-9.12) from the same inventory as the OMV map.
import type { AuditMap, AuditRole } from "../../apps/web/src/lib/audit-map.ts";
import type { Inventory } from "./inventory.ts";
import { assign } from "./model.ts";
import { ontology } from "./ontology-model.ts";

// Compiled into the Rust API, which serves it to system administrators only.
export const AUDIT_MAP_PATH = "backend/crates/taff-api/assets/audit-map.json";

export function auditMap(inventory: Inventory): {
  map: AuditMap;
  problems: string[];
} {
  const { doc, problems } = ontology(inventory);
  const pages = new Map(
    assign(inventory).modules.map((entry) => [
      entry.module.id,
      entry.pages.map((page) => page.route).sort(),
    ]),
  );
  const modules = doc.modules.map((module) => ({
    id: module.id,
    title: module.title,
    summary: module.summary,
    group: module.group,
    functions: module.functions.map((fn) => ({
      action: fn.action,
      roles: (Object.keys(fn.roles) as AuditRole[]).filter(
        (role) => fn.roles[role],
      ),
    })),
    pages: pages.get(module.id) ?? [],
    screens:
      module.details.screens?.filter((name) => !name.startsWith("/")) ?? [],
    tables: module.details.tables ?? [],
    routes: module.details.routes?.length ?? 0,
    tools: module.details.tools?.length ?? 0,
    specs: module.specs.map((spec) => spec.file),
    uses: module.uses,
    usedBy: module.usedBy,
  }));
  const things = doc.things.map((thing) => ({
    id: thing.id,
    title: thing.title,
    tier: thing.tier,
    kind: thing.kind,
    summary: thing.summary,
    modules: [
      ...new Set([...(thing.modules ?? []), ...(thing.computedIn ?? [])]),
    ],
    ...(thing.partOf ? { partOf: thing.partOf } : {}),
    state: thing.planned
      ? ("planned" as const)
      : thing.missing
        ? ("missing" as const)
        : thing.kind === "view"
          ? ("view" as const)
          : ("stored" as const),
  }));
  const flows = doc.flows.map((flow) => ({
    id: flow.id,
    title: flow.title,
    steps: flow.steps.map((step) => ({
      lane: step.lane ?? "System",
      module: step.module,
      title: step.title,
      text: step.text,
    })),
  }));
  return {
    map: {
      version: 1,
      counts: {
        modules: modules.length,
        functions: modules.reduce((sum, m) => sum + m.functions.length, 0),
        things: things.length,
        flows: flows.length,
        pages: modules.reduce((sum, m) => sum + m.pages.length, 0),
      },
      groups: doc.groups,
      modules,
      tiers: doc.tiers.map((tier) => ({ id: tier.id, title: tier.title })),
      things,
      flows,
    },
    problems,
  };
}

export function auditMapText(map: AuditMap): string {
  return `${JSON.stringify(map, null, 1)}\n`;
}
