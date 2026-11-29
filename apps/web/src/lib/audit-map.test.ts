import { describe, expect, it } from "vitest";
import committed from "../../../../backend/crates/taff-api/assets/audit-map.json";
import english from "../../locales/en/audit.json";
import simplified from "../../locales/zh-CN/audit.json";
import traditional from "../../locales/zh-HK/audit.json";
import { isAuditShortcut } from "./audit-command";
import { type AuditMap, focusOf, markOf, pageOf } from "./audit-map";

// Spec docs/spec/architecture-tooling.md TT-9.12: the audit panel.
const map = committed as AuditMap;

describe("pageOf", () => {
  it.each([
    ["/", "/", "tasks"],
    ["/projects", "/projects", "projects"],
    ["/projects/0b7c", "/projects/:id", "projects"],
    ["/tasks/42", "/tasks/:id", "tasks"],
    ["/tasks/42/review", "/tasks/:id/review", "agents"],
    ["/orgs/audit", "/orgs/audit", "audit"],
    ["/admin", "/admin", "orgs"],
    ["/admin/access", "/admin/access", "access"],
    ["/calendar/", "/calendar", "calendar"],
  ])("maps %s to %s in %s", (pathname, route, module) => {
    expect(pageOf(map, pathname)).toEqual({ route, module });
  });

  it("finds no module for an unknown page", () => {
    expect(pageOf(map, "/nowhere/at/all")).toBeNull();
  });

  it("prefers a literal segment over a dynamic one", () => {
    const local: AuditMap = {
      ...map,
      modules: [
        { ...map.modules[0]!, id: "a", pages: ["/x/:id"] },
        { ...map.modules[1]!, id: "b", pages: ["/x/new"] },
      ],
    };
    expect(pageOf(local, "/x/new")?.module).toBe("b");
    expect(pageOf(local, "/x/7")?.module).toBe("a");
  });
});

it("marks the current module and the modules it connects to", () => {
  const projects = map.modules.find((module) => module.id === "projects")!;
  const focus = focusOf(map, "projects");
  expect(markOf(focus, "projects")).toBe("current");
  for (const link of projects.uses)
    expect(markOf(focus, link.id)).not.toBe("none");
  const unrelated = map.modules.find(
    (module) =>
      module.id !== "projects" &&
      !projects.uses.some((link) => link.id === module.id) &&
      !projects.usedBy.some((link) => link.id === module.id),
  );
  if (unrelated) expect(markOf(focus, unrelated.id)).toBe("none");
  expect(markOf(focusOf(map, null), "projects")).toBe("none");
});

it("holds every module, function, concept and flow of the model", () => {
  expect(map.modules.length).toBe(map.counts.modules);
  expect(map.modules.flatMap((module) => module.functions).length).toBe(
    map.counts.functions,
  );
  expect(map.things.length).toBe(map.counts.things);
  expect(map.flows.length).toBeGreaterThan(0);
  const ids = new Set(map.modules.map((module) => module.id));
  for (const flow of map.flows)
    for (const step of flow.steps) expect(ids.has(step.module)).toBe(true);
});

describe("isAuditShortcut", () => {
  const key = (over: Partial<Parameters<typeof isAuditShortcut>[0]>) => ({
    key: "A",
    shiftKey: true,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    ...over,
  });
  it("accepts Ctrl+Shift+A and Cmd+Shift+A", () => {
    expect(isAuditShortcut(key({ ctrlKey: true }))).toBe(true);
    expect(isAuditShortcut(key({ metaKey: true, key: "a" }))).toBe(true);
  });
  it("ignores select-all, plain typing and other chords", () => {
    expect(isAuditShortcut(key({ ctrlKey: true, shiftKey: false }))).toBe(
      false,
    );
    expect(isAuditShortcut(key({}))).toBe(false);
    expect(isAuditShortcut(key({ ctrlKey: true, altKey: true }))).toBe(false);
    expect(isAuditShortcut(key({ ctrlKey: true, key: "k" }))).toBe(false);
  });
});

it("ships the panel's strings in every locale, outside common.json", () => {
  const keys = (value: object, prefix = ""): string[] =>
    Object.entries(value)
      .flatMap(([key, child]) =>
        typeof child === "object" && child !== null
          ? keys(child, `${prefix}${key}.`)
          : [`${prefix}${key}`],
      )
      .sort();
  expect(keys(simplified)).toEqual(keys(english));
  expect(keys(traditional)).toEqual(keys(english));
  expect(keys(english)).toContain("title");
});
