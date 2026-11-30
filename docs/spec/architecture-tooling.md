# Spec: Architecture tooling

Living specification for Taff’s source inventory and function map.

Status: implemented on main.

## Users and roles

| Role | Can |
| --- | --- |
| Developer | Regenerate and inspect the architecture model |
| System administrator | Open the audit panel on any page of the app |

## Requirements

### Architecture model (TT-9)

- TT-9.1 The repository shall hold one architecture model in LikeC4 source
  files under `architecture/`. `spec.c4` names the kinds of element and
  relationship; `runtime.c4`, `domain.c4` and `views.c4` are written by
  hand; `generated/modules.c4` is generated.
- TT-9.2 `pnpm arch:gen` shall build the generated file from the code: every
  table in `packages/db/src/schema.ts`, every REST route and MCP tool in
  `apps/api/src`, every literal Axum route with named handlers in
  `backend/crates/taff-api/src`, every source file in `packages/core/src`,
  every page in `apps/web/app`, and which tables each core file imports.
- TT-9.3 `scripts/architecture/modules.ts` shall assign each of those to
  exactly one function module. The unit tests shall fail when the code gains a
  table, core file, route, tool or page that no module claims, when two
  modules claim one, when a module names a file that does not exist, or when
  the committed generated file differs from a fresh run. The design shall
  place `/api/members` under Organizations and `/api/member-rates` under Tasks.
- TT-9.4 `pnpm arch:view`, `pnpm arch:build` and `pnpm arch:check` shall
  run LikeC4 1.60.0 on demand through `pnpm dlx`. LikeC4 shall not be a
  dependency of any package, and `pnpm check` shall not need it or the
  network: the gate covers TT-9.3 through the unit tests only.
- TT-9.6 `pnpm arch:map` shall build the function map, one self-contained
  page, from the same inventory. For each module it shall show its functions
  with the roles that may use them, taken from the generated permissions
  matrix; the requirement groups of its specifications; the flows it takes
  part in; and the modules whose tables its code imports and the modules
  that import its own. Tables, routes, tools and files shall be available as
  folded detail. The unit tests shall fail when a module is in no lane, when
  a permission action or a specification has no module, or when a flow step
  names a module that does not exist.
- TT-9.7 `pnpm arch:map` shall write one OMV document,
  `architecture/omv.json`, with three parts. O: the object types and the
  relation types, each relation type with a meaning, the types it may join
  and a reading in both directions. M: every concept, role, function,
  module, flow, step, specification, requirement, table, route, tool, screen
  and core file as an object, and typed relations between them; a concept
  carries its tier and the number of tables that cannot exist without it.
  V: the questions, each naming the relation types it follows and its form.
- TT-9.8 Every view on the page shall be produced by `view(document, centre,
  question, context)` and shall show its centre, question, context, form and
  model version. Any object may be the centre. The questions are Structure,
  Responsibility, Authority, Flow, Time, Resource, Dependency and Value and
  proof. A question the model cannot fully answer shall say what is missing.
- TT-9.9 The unit tests shall fail when an object has no type in O, when a
  relation joins types O does not allow, when a table belongs to no concept
  or to two, or when the committed document is stale.
- TT-9.10 `scripts/omv/` (format, validation, view function, viewer, page
  builder, standard repository vocabulary) shall import nothing from outside
  its folder, so it can move to another repository unchanged.
- TT-9.11 `pnpm arch:benchmark` shall write `docs/benchmark/function-map.md`
  with the func-map skill (`.claude/skills/func-map/`): the skill's
  project-management catalog (functions by group and category, and the
  products each is seen in) and Taff's assessment in
  `scripts/architecture/benchmark.ts` (one mark per catalog function). Each
  group on the page shall fold open and shut. Each function Taff has or partly has shall name objects of the
  OMV model. The unit tests shall fail when a named object does not exist,
  when a catalog function has no mark, when a partial mark has no note, or
  when the committed table is stale. The table states what the reading
  material says about other products; it does not claim to have tested them.
- TT-9.12 `pnpm arch:map` shall also write
  `backend/crates/taff-api/assets/audit-map.json` from the same inventory: every
  module with its lane, functions and the roles that may use them, pages,
  screens, tables, route and tool counts, specifications and the modules it
  reads from and is read by; every ontology concept with its tier, kind,
  state and owning modules; and every flow. Audit mode shall be off until a system
  administrator commands it, on any signed-in page, with the search command
  "Audit mode" or Ctrl/Cmd+Shift+A; nobody else is offered the command or
  has a listener for it, and the same command turns it off. While on, the
  panel folds to an edge tab and unfolds, Escape folds it, its close button
  ends audit mode, and the mode lasts for the browser tab. Unfolded,
  it shall name the current page's route and owning module and show four
  tabs: the module's functions, connections and where it lives; all modules
  by lane; the ontology by tier; and the flows. The current module, the
  modules it reads from and the modules that read it shall be marked in each
  tab, and any module may be inspected without leaving the page. Audit mode
  shall be a separate module that costs everyone else nothing: the Rust API
  module `audit_map` serves the map compiled into its binary at
  `/api/admin/audit-map` (behind Caddy's api-rs route), reads no organization
  data, and answers 404 with no body to anyone who is not a system
  administrator. The web server holds no audit route. The panel's code,
  styles and strings (`locales/<locale>/audit.json`) load only in the
  admin-only chunk; shared code carries only the command name and shortcut
  (`apps/web/src/lib/audit-command.ts`) and `common.json` only the command
  label. The tests shall fail when the committed map is stale, when a page
  maps to the wrong module, when the route serves a person who is not a
  system administrator, or when panel code or strings enter shared files.
- TT-9.13 Every view (a concept computed on read and not stored) shall name
  the modules whose code computes it (`COMPUTED_IN` in
  `scripts/architecture/ontology.ts`), and the OMV document shall link each
  with a `computed_in` relation. The unit tests shall fail when a view names
  no module, when a non-view names one, or when a named module does not
  exist.
- TT-9.5 The model describes the code; it grants nothing. The only runtime
  reader is the audit panel (TT-9.12), which displays a generated snapshot to
  system administrators and decides no access. A sub-project level and a level above the organization appear in
  `domain.c4` marked `not_modelled` until the owner decides them.

## Acceptance

| Requirement | Evidence |
| --- | --- |
| TT-9.13 | scripts/architecture/architecture.test.ts ("every view is linked to the module that computes it") |
| TT-9.12 | backend/crates/taff-api/tests/audit_map.rs (map for a system administrator; empty 404 for a member, a forged cookie, an unknown session and no session); apps/web/src/lib/audit-map.test.ts (page to module, marks, shortcut, strings in every locale); scripts/architecture/architecture.test.ts (map is current, served only by the Rust module, nothing in shared code or common.json, command offered only to system administrators); e2e/audit-panel.spec.ts (member versus system administrator, in three locales) ([milestone 206](../milestones/206-admin-audit-panel.md)) |
| TT-9 | scripts/architecture/architecture.test.ts (including route ownership); eight questions exercised from three centres in Chromium ([milestone 160](../milestones/160-omv-map.md)); function map opened in Chromium at 1440 and 400 px with no page error ([milestone 158](../milestones/158-function-map.md)); `pnpm arch:check` valid on LikeC4 1.60.0 ([milestone 157](../milestones/157-architecture-model.md)) |

## Sources

- [Architecture guide](../../architecture/README.md)
- [ADR 0033](../adr/0033-likec4-architecture-model.md)
