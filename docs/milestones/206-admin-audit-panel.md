# 206 · Admin audit mode

- Audit mode is off until a system administrator commands it on any
  signed-in page: the search command "Audit mode (system administrators)"
  or Ctrl/Cmd+Shift+A. Members, guests and agents are not offered the
  command, have no listener for it and never download the panel's code.
- While on, the panel names the page's route and owning module and shows
  four tabs: Page (functions with role marks, connections, screens, tables,
  interface counts, specifications), Modules (21 by lane), Ontology (78
  concepts by tier) and Flows (5 sample flows). The current module, the
  modules it reads from and the modules that read it are marked in every
  tab; any module can be inspected in place. It folds to an edge tab and
  unfolds; Escape folds it; its close button or the same command ends audit
  mode. The mode lasts for the browser tab.
- Data: `pnpm arch:map` writes `apps/web/src/lib/audit-map.generated.json`
  from the same inventory as the OMV map. `/admin/audit-map` serves it,
  private and uncached, only to a system administrator; the proxy and the
  route both answer 404 to anyone else.
- Spec: architecture-tooling.md TT-9.12 added; TT-9.5 now names the panel as
  the one runtime reader of the model (display only, decides no access).
- Review: real screens of the running app with its demo data, captured as a
  disposable system-administrator account the demo admin invited through
  the product's invite flow, beside the live panel; published as an artifact.
- Validation: `e2e/audit-panel.spec.ts` passed in en, zh-CN and zh-HK twice
  against the local stack (member: no listener, command, tab or map; admin:
  off until commanded, shortcut, fold, unfold, close, search command,
  navigation). Full `pnpm check` results are in the pull request.
- Open decisions: none. The panel overlays the right edge of the page
  rather than narrowing it.
