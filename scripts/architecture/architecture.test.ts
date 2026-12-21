import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { CATALOG } from "../../.claude/skills/func-map/catalogs/project-management.ts";
import { check } from "../../.claude/skills/func-map/scripts/func-map.ts";
import { tree, validate as validateOmv, view } from "../omv/omv.ts";
import { AUDIT_MAP_PATH, auditMap, auditMapText } from "./audit-map.ts";
import { ASSESSMENT } from "./benchmark.ts";
import { known, taffMarkdown } from "./benchmark-doc.mts";
import { focusModel } from "./focus-model.ts";
import { inventory, repoRoot, rustRoutes } from "./inventory.ts";
import { assign, render } from "./model.ts";
import { MODULES } from "./modules.ts";
import { omv } from "./omv-model.ts";
import { ontology } from "./ontology-model.ts";
import { validate } from "./ontology-types.ts";
import { authorities, authorityFor } from "./tool-authority.ts";

// Spec docs/spec/architecture-tooling.md TT-9: the architecture model follows the code.
const found = inventory();
const assignment = assign(found);

test("the scan finds every kind of thing the model maps", () => {
  expect(found.tables.length).toBeGreaterThan(0);
  expect(found.routes.length).toBeGreaterThan(0);
  expect(found.tools.length).toBeGreaterThan(0);
  expect(found.core.length).toBeGreaterThan(0);
  expect(found.pages.length).toBeGreaterThan(0);
  // timeline.ts imports the three planning tables; a broken scan loses them.
  expect(
    found.core.find((file) => file.name === "timeline.ts")?.tables,
  ).toEqual(
    expect.arrayContaining(["milestones", "task_dependencies", "task_plans"]),
  );
});

test("every table, core file, route, tool and page belongs to one module", () => {
  expect(assignment.unmapped).toEqual([]);
  expect(assignment.conflicts).toEqual([]);
});

test.each([
  ["tasks.criteria.list", "tasks"],
  ["tasks.links.list", "tasks"],
  ["projects.phases.list", "projects"],
  ["projects.updates.list", "projects"],
])("Rust tool %s belongs to %s", (name, owner) => {
  const matches = found.tools.filter((tool) => tool.name === name);
  expect(matches).toHaveLength(1);
  expect(matches[0]?.file).toBe(
    "backend/crates/taff-api/src/mcp_read_tools.rs",
  );
  expect(
    assignment.modules.find(({ tools }) =>
      tools.some((tool) => tool.name === name),
    )?.module.id,
  ).toBe(owner);
});

test.each([
  ["/api/members", "orgs"],
  ["/api/member-rates", "tasks"],
])("%s belongs to %s", (path, moduleId) => {
  expect(
    assignment.modules.find(({ routes }) =>
      routes.some((route) => route.path === path),
    )?.module.id,
  ).toBe(moduleId);
});

test("unplaced Rust routes fail the same placement check as Node routes", () => {
  const file = "backend/crates/taff-api/src/routes/fixture.rs";
  const routes = rustRoutes(
    `Router::new().route(
      "/api/unplaced/{id}",
      get(handlers::fixture).patch(update).delete(remove),
    )`,
    file,
  );
  expect(routes).toEqual(
    ["GET", "PATCH", "DELETE"].map((method) => ({
      method,
      path: "/api/unplaced/{id}",
      file,
    })),
  );
  expect(assign({ ...found, routes }).unmapped).toEqual([
    "route GET /api/unplaced/{id}",
    "route PATCH /api/unplaced/{id}",
    "route DELETE /api/unplaced/{id}",
  ]);
});

test("module ids are unique and every listed screen and source file exists", () => {
  expect(new Set(MODULES.map((module) => module.id)).size).toBe(MODULES.length);
  const missing: string[] = [];
  for (const module of MODULES)
    for (const file of [
      ...(module.components ?? []).map(
        (name) => `apps/web/src/components/${name}`,
      ),
      ...(module.sources ?? []),
    ])
      try {
        readFileSync(path.join(repoRoot, file));
      } catch {
        missing.push(`${module.id}: ${file}`);
      }
  expect(missing).toEqual([]);
});

test.each([
  ["teams", "structure"],
  ["collections", "structure"],
  ["goals", "structure"],
  ["org-groups", "structure"],
  ["task-projects", "structure"],
  ["fields", "structure"],
  ["project-templates", "structure"],
  ["workflow-states", "workflow"],
  ["workflow-rules", "workflow"],
  ["task-reviews", "workflow"],
  ["automations", "workflow"],
  ["intake", "workflow"],
  ["documents", "documents"],
  ["baselines", "planning"],
  ["timelines", "planning"],
  ["cycles", "planning"],
  ["appetites", "planning"],
  ["hill-points", "planning"],
  ["capacity", "planning"],
  ["scenarios", "planning"],
])(
  "reserved API family %s resolves to %s and excludes adjacent names",
  (prefix, owner) => {
    const base = `/api/${prefix}`;
    const routes = [base, `${base}/{id}`, `${base}-fixture`].map((route) => ({
      method: "GET",
      path: route,
      file: "backend/crates/taff-api/src/routes/fixture.rs",
    }));
    const mapped = assign({ ...found, routes });
    expect(
      mapped.modules.find((entry) => entry.module.id === owner)?.routes,
    ).toEqual(routes.slice(0, 2));
    expect(mapped.unmapped).toEqual([`route GET ${base}-fixture`]);
  },
);

test("the committed generated model is current", () => {
  expect(
    readFileSync(
      path.join(repoRoot, "architecture/generated/modules.c4"),
      "utf8",
    ),
  ).toBe(render(assignment));
});

test("the function map places every module, permission action, spec and flow step", () => {
  const map = focusModel(found);
  expect(map.problems).toEqual([]);
  expect(map.modules.map((module) => module.id).sort()).toEqual(
    MODULES.map((module) => module.id).sort(),
  );
  // Every action of the generated permissions matrix is some module's function.
  const actions = map.modules.flatMap((module) => module.functions);
  expect(actions.length).toBeGreaterThan(0);
  expect(new Set(actions.map((fn) => fn.action)).size).toBe(actions.length);
  expect(
    map.modules.find((module) => module.id === "tasks")?.functions,
  ).toContainEqual({
    action: "task:create",
    roles: { admin: true, member: true, guest: false, agent: true },
  });
  // Planning reads the tasks table, so it depends on the tasks module.
  expect(
    map.modules
      .find((module) => module.id === "planning")
      ?.uses.map((use) => use.id),
  ).toContain("tasks");
});

test("the ontology places every table in one thing and every reference resolves", () => {
  const { doc, problems } = ontology(found);
  expect(problems).toEqual([]);
  expect(validate(doc)).toEqual([]);
  // The ranking is measured: more tables need a member than anything else.
  const ranked = [...doc.things].sort(
    (a, b) => (b.dependents ?? 0) - (a.dependents ?? 0),
  );
  expect(ranked[0]?.id).toBe("member");
  expect(doc.things.find((thing) => thing.id === "task")?.modules).toEqual([
    "tasks",
  ]);
  // The sub-project is still missing. A group of organizations has a plan.
  expect(
    doc.things.filter((thing) => thing.missing).map((thing) => thing.id),
  ).toEqual(["subproject"]);
});

test("the planned work specs are placed in every intended module", () => {
  const map = focusModel(found);
  for (const [file, owners] of [
    ["work-structure.md", ["structure"]],
    ["planning-time.md", ["planning"]],
    ["workflow.md", ["documents", "workflow"]],
  ] as const) {
    expect(
      map.modules
        .filter((module) => module.specs.some((spec) => spec.file === file))
        .map((module) => module.id)
        .sort(),
    ).toEqual(owners);
  }
});

test("validate reports a reference that does not resolve", () => {
  const { doc } = ontology(found);
  const broken = {
    ...doc,
    things: [
      ...doc.things,
      { ...doc.things[1]!, id: "orphan", partOf: "nowhere" },
    ],
  };
  expect(validate(broken)).toContain("thing orphan is part of unknown nowhere");
});

test("the omv engine imports nothing from the repository it describes", () => {
  const folder = path.join(repoRoot, "scripts/omv");
  const outside = readdirSync(folder)
    .filter((file) => file.endsWith(".ts"))
    .flatMap((file) =>
      [
        ...readFileSync(path.join(folder, file), "utf8").matchAll(
          /from "(\.\.[^"]*)"/g,
        ),
      ].map((match) => `${file}: ${match[1]}`),
    );
  expect(outside).toEqual([]);
});

// Spec TT-9.7: O, M and V are one document, and every view comes from view().
const built = omv(found);
test("planned concepts identify their plan task and appear under their proposed parent", () => {
  const planned = built.doc.m.objects.filter(
    (item) => item.attrs?.kind === "planned",
  );
  expect(planned).toHaveLength(14);
  expect(
    planned.every(
      (item) =>
        ["0005", "0006"].includes(String(item.attrs?.plan)) &&
        item.attrs?.task &&
        !item.attrs.stored,
    ),
  ).toBe(true);
  // Plan 0006 places the five functions no earlier plan covered.
  const sixth = planned.filter((item) => item.attrs?.plan === "0006");
  expect(sixth.map((item) => item.id).sort()).toEqual([
    "concept:agent_definition",
    "concept:agent_trigger",
    "concept:funding_proposal",
    "concept:utilization",
  ]);
  expect(sixth.every((item) => /^G[2-4]$/.test(String(item.attrs?.task)))).toBe(
    true,
  );
  expect(
    planned.find((item) => item.id === "concept:org_group")?.attrs?.task,
  ).toBe("W4");
  expect(tree(built.doc, "concept:workflow-state", "part_of").up).toEqual([
    "product:taff",
    "concept:system",
    "concept:organization",
    "concept:team",
  ]);
});

test("the OMV document obeys its own O and the committed copy is current", () => {
  expect(built.problems).toEqual([]);
  expect(validateOmv(built.doc)).toEqual([]);
  expect(
    readFileSync(path.join(repoRoot, "architecture/omv.json"), "utf8"),
  ).toBe(`${JSON.stringify(built.doc, null, 1)}\n`);
  // A relation between types O does not allow is reported.
  const broken = {
    ...built.doc,
    m: {
      ...built.doc.m,
      relations: [
        ...built.doc.m.relations,
        { from: "concept:task", to: "concept:project", type: "may_do" },
      ],
    },
  };
  expect(validateOmv(broken)).toContain(
    "concept:task -may_do-> concept:project: concept may not be its source",
  );
});

test("a view is one centre, one question, and says what produced it", () => {
  const structure = view(built.doc, "concept:task", "structure");
  expect(structure.provenance).toEqual({
    centre: "Task",
    question: "Structure",
    source: "taff01",
    conditions: ["viewer: anyone", "depth: one relation from the centre"],
    form: "tree",
  });
  const contains = structure.groups.find((group) => group.direction === "in");
  expect(contains?.items.map((item) => item.id)).toContain("concept:subtask");
  expect(tree(built.doc, "concept:task", "part_of").up).toEqual([
    "product:taff",
    "concept:system",
    "concept:organization",
    "concept:project",
  ]);
  // The same model answers another question from another centre.
  const guest = view(built.doc, "role:guest", "authority", {
    viewer: "role:guest",
  });
  expect(guest.provenance.conditions[0]).toBe("viewer: Guest");
  expect(
    guest.groups.find((group) => group.relation === "may_do")?.items.length,
  ).toBeGreaterThan(0);
  const needs = view(built.doc, "module:planning", "dependency");
  expect(
    needs.groups
      .find(
        (group) => group.relation === "depends_on" && group.direction === "out",
      )
      ?.items.map((item) => item.id),
  ).toContain("module:tasks");
  expect(() => view(built.doc, "concept:task", "nonsense")).toThrow();
});

// Spec TT-9.11: the function map claims only what the model can show.
test("the Work, Planning and Execution gaps point to their planned concepts", () => {
  const groups = [
    "Work structure",
    "Planning and time",
    "Execution and workflow",
  ];
  for (const { id, group } of CATALOG.functions) {
    if (!groups.includes(group)) continue;
    const mark = ASSESSMENT.marks[id];
    expect(mark?.where?.length ?? 0, id).toBeGreaterThan(0);
    if (mark?.status === "yes") continue;
    const concepts = built.doc.m.objects.filter(
      (item) =>
        item.attrs?.kind === "planned" && mark?.where?.includes(item.id),
    );
    expect(concepts.length, id).toBeGreaterThan(0);
    for (const concept of concepts)
      expect(
        mark?.note?.endsWith(
          `Planned: plan ${concept.attrs?.plan}, ${concept.attrs?.task}.`,
        ),
        id,
      ).toBe(true);
  }
});

test("Taff's function map marks every catalog function and points at real objects", () => {
  const evidence = known();
  expect(check(CATALOG, ASSESSMENT, evidence)).toEqual([]);
  expect(
    readFileSync(path.join(repoRoot, "docs/benchmark/function-map.md"), "utf8"),
  ).toBe(taffMarkdown(evidence));
  // The check catches a claim that points at nothing and an unmarked function.
  const broken = {
    ...ASSESSMENT,
    marks: {
      ...ASSESSMENT.marks,
      projects: { status: "yes" as const, where: ["concept:nothing"] },
    },
  };
  delete (broken.marks as Record<string, unknown>).labels;
  expect(check(CATALOG, broken, evidence)).toEqual([
    "function projects points at unknown concept:nothing",
    "function labels has no mark",
  ]);
});

// TT-9.12: the audit panel's map follows the model, and only admins reach it.
test("the committed audit map is current", () => {
  const { map, problems } = auditMap(found);
  expect(problems).toEqual([]);
  expect(readFileSync(path.join(repoRoot, AUDIT_MAP_PATH), "utf8")).toBe(
    auditMapText(map),
  );
  expect(map.counts.pages).toBe(found.pages.length);
});

test("audit mode runs in its own Rust module and costs members nothing", () => {
  const read = (file: string) =>
    readFileSync(path.join(repoRoot, file), "utf8");
  // The map is served by the Rust API only, behind Caddy's api-rs route.
  expect(read("deploy/Caddyfile")).toContain(
    "handle /api/admin/audit-map {\n\t\treverse_proxy taff-api-rs:3003",
  );
  expect(read("backend/crates/taff-api/src/lib.rs")).toContain(
    '.route("/api/admin/audit-map", get(audit_map::map))',
  );
  expect(read("apps/web/proxy.ts")).not.toContain("audit");
  // The panel chunk loads only for a system administrator.
  expect(read("apps/web/src/components/app-shell.tsx")).toContain(
    "me.data.user.systemAdmin === true && <AuditPanel />",
  );
  // Shared code and strings carry only the command, never the panel.
  const search = read("apps/web/src/components/search-dialog.tsx");
  expect(search).toContain('from "../lib/audit-command"');
  expect(search).not.toContain("audit-map");
  expect(read("apps/web/src/lib/audit-command.ts")).not.toMatch(/^import /m);
  for (const locale of ["en", "zh-CN", "zh-HK"])
    expect(
      Object.keys(JSON.parse(read(`apps/web/locales/${locale}/common.json`))),
    ).not.toContain("auditPanel");
});

test("only a system administrator is offered the audit command", () => {
  const search = readFileSync(
    path.join(repoRoot, "apps/web/src/components/search-dialog.tsx"),
    "utf8",
  );
  expect(search).toContain(
    "...(me.user.systemAdmin === true ? ADMIN_COMMANDS : [])",
  );
  const panel = readFileSync(
    path.join(repoRoot, "apps/web/src/components/audit-panel.tsx"),
    "utf8",
  );
  // Off until commanded: no visible tab is rendered in the off state.
  expect(panel).toContain('if (mode === "off" || !map.data) return null;');
});

// TT-9.13: every view (computed on read, not stored) names the module that computes it.
test("every view is linked to the module that computes it", () => {
  const { doc, problems } = ontology(found);
  expect(problems).toEqual([]);
  const views = doc.things.filter((thing) => thing.kind === "view");
  expect(views.length).toBeGreaterThan(0);
  for (const view of views)
    expect(view.computedIn?.length, view.id).toBeGreaterThan(0);
  expect(
    validate({ ...doc, things: [{ ...views[0]!, computedIn: [] }] }),
  ).toContain(`view ${views[0]!.id} names no module that computes it`);
  const links = omv(found).doc.m.relations.filter(
    (relation) => relation.type === "computed_in",
  );
  expect(links.length).toBe(
    views.reduce((sum, view) => sum + (view.computedIn?.length ?? 0), 0),
  );
});

test("each MCP tool exposes its conditional authority once", () => {
  expect(authorities.flatMap((a) => a.tools).sort()).toEqual(
    found.tools.map((t) => t.name).sort(),
  );
  for (const { name } of found.tools) {
    const row = authorityFor(name);
    for (const field of [
      row.actions,
      row.scopes,
      row.condition,
      row.resource,
      row.projection,
    ])
      expect(field.length).toBeGreaterThan(0);
  }
  expect(authorityFor("projects.scenarios.list").actions).toEqual([
    "workspace:read",
    "scenario:read",
  ]);
});
