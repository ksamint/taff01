# 206 · Admin audit panel

- A system administrator now sees an Audit tab on the right edge of every
  signed-in page. It unfolds into a panel that names the page's route and
  owning module, and shows four tabs: Page (functions with role marks,
  connections, screens, tables, interface counts, specifications), Modules
  (all 21 by lane), Ontology (78 concepts by tier) and Flows (5 sample
  flows). The current module, the modules it reads from and the modules
  that read it are marked in every tab; any module can be inspected in
  place. Escape folds it; the fold state and tab are kept in the browser.
- Data: `pnpm arch:map` writes `apps/web/src/lib/audit-map.generated.json`
  (46 KB) from the same inventory as the OMV map. `/admin/audit-map` serves
  it, private and uncached, only to a system administrator; the proxy and
  the route both answer 404 to anyone else. The panel chunk and its CSS load
  only when `me.user.systemAdmin` is true.
- Spec: architecture-tooling.md TT-9.12 added; TT-9.5 now names the panel as
  the one runtime reader of the model (display only, decides no access).
- Review page: the real `AuditPanelView`, bundled over a sample app frame,
  published as an artifact for the owner's review.
- Fast checks: lint, web and scripts typecheck, `arch:gen --check`, and
  vitest over `scripts` and `apps/web/src/lib` (407 passed, 1 skipped,
  including 17 audit-map tests and the CJK glyph check) passed. The full `pnpm check`
  and a browser run against the live stack were not run in this session
  (no database or API here).
- Open decisions: none. Missing: an e2e test on the running stack.
