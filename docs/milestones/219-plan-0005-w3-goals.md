# 219 · Plan 0005 W3: goals

Owner, 2026-12-18: "dev till W6 and launch web app for taff".

- Anyone in an organization but a guest creates a goal on `/orgs/goals`
  (from Organizations) with a start, a target and an optional unit, and owns
  it. The owner or an admin records values with a note, links active
  collections and projects, renames, re-targets, archives and restores. Only
  an admin hands a goal to another owner (a person, not a guest). Edits carry
  a version. Members read goals and the newest 100 measurements; a guest has
  no goal directory.
- Current value = newest measurement, else the start. Progress on screen is
  (current − start) / (target − start), clamped to 0–100%.
- Agents read through the Rust MCP tool `goals.list` (`tasks:read`; catalog
  46 tools). No write path.
- Rust: migration 0054 (`goals`, `goal_links`, `goal_updates`, audited; an
  owner or measurer who leaves is cleared, measurements stay), `/api/goals`
  routes, Caddy → `taff-api-rs`. Values are `double precision` within ±10¹².
- Function map: goals and initiatives-advance-goals now yes (60/86 yes).

Decisions taken (plan 0005 says build, do not wait; overrule any):
1. Admins manage every goal, so a goal whose owner left is not stranded.
2. An owner may archive their own goal; only an admin reassigns it.
3. Start and target must differ (progress needs a direction); a goal may
   go down (target below start).
4. Measurements take an optional 280-character note.
5. zh: 衡 is not in the bundled font, so the hint says 记录 / 記錄.

Validation (this container, Linux):
- `cargo test -p taff-api --test goals` (every role, demotion, a departed
  owner, archive, links, limits, audit): pass. `collections` still passes.
- Rust fmt and clippy `-D warnings`: clean. `taff-contract` schema tests pass.
- `pnpm test`: 2473 passed, 3 skipped. `pnpm lint`: clean.
- tsc for schemas, db, web, api and `tsconfig.scripts.json`: clean (turbo
  cannot spawn here, so per package).
- `e2e/goals.spec.ts` + `e2e/collections.spec.ts`, en / zh-CN / zh-HK: 6/6.

Not run: build, perf budget, full e2e, full `pnpm check` (release head).
Next: W6 custom fields.
