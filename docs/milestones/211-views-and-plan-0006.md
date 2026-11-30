# 211 · Views linked to modules; plan 0006

- The function-map review (artifact, 2026-11-30) found ten present functions
  whose evidence was a computed view with no link to any module, and five
  missing functions that no plan covered.
- Views: a new O relation `computed_in` ("is computed in" / "computes") links
  each view to the modules whose code computes it (`COMPUTED_IN` in
  `scripts/architecture/ontology.ts`), taken from the owning route, core
  file or screen: Gantt and completion → Planning (`plan-model.ts`,
  `timeline.ts`); board → Tasks and Projects; project margin → Projects;
  relations graph → Relations; sectors → Sectors; brief → AI brief; planned
  multi-project timeline, workload and utilization → Planning. Validation
  fails when a view names no module (spec TT-9.13). The OMV document gains
  exactly these ten `computed_in` relations and nothing else.
- Plan 0006 places agent memory (G1), agents and triggers built without
  code (G2), staffing and utilization (G3), deciding which work to fund (G4)
  and dashboards across projects (G5): six planned concepts, five route
  claims (Agents, Planning, Work structure, AI brief), and assessment notes.
  G1 and G5 can start now; G2, G3 and G4 wait for plan 0005 E5/C4, T6 and
  W2/W3.
- Fast checks: lint, scripts typecheck, 414 script and web tests.
- Open decisions: none.
