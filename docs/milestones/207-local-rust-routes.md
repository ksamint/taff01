# 207 · Rust routes in the local stack

- Three browser tests failed on `main` in a local gate run:
  `timeline.spec.ts:217` (dependency removed toast), `timeline.spec.ts:477`
  (phone finance strip) and `optimistic-m4.spec.ts:361` (embedded review
  alert). One cause: paths that only the Rust API serves (costs, member rates,
  project phases, project updates, task criteria, task links, time entries)
  returned 404 locally, because Next sent every `/api` path to the Node API.
  In production Caddy sends them to api-rs, so production was not affected.
  The 404 put "That item is no longer available" on the project and review
  screens, which moved the chart, hid the toast and added a second alert.
- Fix: `apps/web/rust-routes.ts` lists those paths. With
  `API_RS_INTERNAL_URL` set (now in `.env.example`), Next rewrites them to
  the Rust API, and `pnpm dev`, Playwright and the release stack start
  `taff-api` there. `pnpm mcp:smoke` falls back to it as the MCP front.
  `turbo.json` passes `API_RS_INTERNAL_URL` to the build, since Next bakes
  rewrites into the production build the release stack serves.
  `scripts/rust-routes.test.ts` keeps the list in step with the Caddyfile and
  with the routes the Rust API declares.
- Spec: tooling.md TT-12.
- Validation: the two spec files passed 36 of 36 in en, zh-CN and zh-HK, twice.
  Full `pnpm check` results are in the pull request.
- Operators: add `API_RS_INTERNAL_URL=http://127.0.0.1:3003` to the local
  `.env`; the first run builds the Rust API in release mode.
- Open decisions: none.
