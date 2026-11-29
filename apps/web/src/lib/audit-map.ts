// The audit map: a read-only snapshot of the architecture model that the
// system-admin audit panel shows (spec architecture-tooling.md TT-9.12).
// `pnpm arch:map` writes it from scripts/architecture; it decides no access.

export type AuditRole = "admin" | "member" | "guest" | "agent";
export type AuditFunction = { action: string; roles: AuditRole[] };
export type AuditLink = { id: string; count: number };
export type AuditModule = {
  id: string;
  title: string;
  summary: string;
  group: string;
  functions: AuditFunction[];
  /** Page routes of apps/web/app, with `:name` for a dynamic segment. */
  pages: string[];
  /** Screen components that are not pages. */
  screens: string[];
  tables: string[];
  routes: number;
  tools: number;
  specs: string[];
  uses: AuditLink[];
  usedBy: AuditLink[];
};
export type AuditThing = {
  id: string;
  title: string;
  tier: number;
  kind: string;
  summary: string;
  modules: string[];
  partOf?: string;
  state: "stored" | "planned" | "missing" | "view";
};
export type AuditFlow = {
  id: string;
  title: string;
  steps: { lane: string; module: string; title: string; text: string }[];
};
export type AuditMap = {
  version: 1;
  counts: {
    modules: number;
    functions: number;
    things: number;
    flows: number;
    pages: number;
  };
  groups: { id: string; title: string; modules: string[] }[];
  modules: AuditModule[];
  tiers: { id: number; title: string }[];
  things: AuditThing[];
  flows: AuditFlow[];
};

function pattern(route: string): RegExp {
  const parts = route
    .split("/")
    .map((part) =>
      part.startsWith(":")
        ? "[^/]+"
        : part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
    );
  return new RegExp(`^${parts.join("/")}/?$`);
}

/** The page route and owning module of a browser path, or null when none. */
export function pageOf(
  map: AuditMap,
  pathname: string,
): { route: string; module: string } | null {
  const candidates = map.modules.flatMap((module) =>
    module.pages.map((route) => ({ route, module: module.id })),
  );
  // A literal segment beats a dynamic one: /projects/new before /projects/:id.
  const literal = (route: string) =>
    route.split("/").filter((part) => part && !part.startsWith(":")).length;
  candidates.sort(
    (a, b) =>
      literal(b.route) - literal(a.route) || b.route.length - a.route.length,
  );
  return (
    candidates.find((candidate) => pattern(candidate.route).test(pathname)) ??
    null
  );
}

export type AuditFocus = {
  module: string | null;
  /** Modules the current module's code reads from. */
  uses: Set<string>;
  /** Modules whose code reads the current module's tables. */
  usedBy: Set<string>;
};

export function focusOf(map: AuditMap, moduleId: string | null): AuditFocus {
  const module = map.modules.find((item) => item.id === moduleId);
  return {
    module: module?.id ?? null,
    uses: new Set(module?.uses.map((link) => link.id) ?? []),
    usedBy: new Set(module?.usedBy.map((link) => link.id) ?? []),
  };
}

export type AuditMark = "current" | "uses" | "usedBy" | "none";
export function markOf(focus: AuditFocus, moduleId: string): AuditMark {
  if (focus.module === moduleId) return "current";
  if (focus.uses.has(moduleId)) return "uses";
  if (focus.usedBy.has(moduleId)) return "usedBy";
  return "none";
}

/** Off until a system administrator commands it; then folded or open. */
export type AuditMode = "off" | "folded" | "open";
/** Window event the admin-only search command sends to toggle audit mode. */
export const AUDIT_COMMAND_EVENT = "taff:audit-mode";
/** Ctrl+Shift+A, or Cmd+Shift+A on a Mac, toggles audit mode. */
export function isAuditShortcut(event: {
  key: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
}): boolean {
  return (
    event.shiftKey &&
    (event.ctrlKey || event.metaKey) &&
    !event.altKey &&
    event.key.toLowerCase() === "a"
  );
}
