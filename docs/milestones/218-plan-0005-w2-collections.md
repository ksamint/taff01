# 218 · Plan 0005 W2: collections of projects

Owner, 2026-12-17: "review pr and continue dev". No pull request was open;
PR 179 (timeline reads, merged) was reviewed: no defect found. The next queue
item is plan 0005 W2.

- An organization admin creates collections on `/orgs/collections` (opened
  from Organizations): kind initiative or portfolio, at the top or inside
  another, at most three levels, and names a lead (a person who is not a
  guest). The lead renames it, changes its kind, moves it under a collection
  it also leads and links projects. Only an admin changes the lead, archives
  or restores. Edits carry a version.
- Each collection rolls up its projects and those of its active descendants,
  each project once: projects, tasks, done, overdue, and projects by the
  health of their latest update. The list shows a tree with progress and
  projects at risk.
- Members read every collection; a guest has no collection directory.
  Agents read active collections and roll-ups through the Rust MCP read tool
  `collections.list` (`tasks:read`; catalog 45 tools). No write path.
- Rust: tables `collections`, `collection_projects` (migration 0053,
  audited; the lead's key into `members` clears only the lead), `taff-db`
  `collections`, routes `/api/collections` (Caddy → `taff-api-rs`; local
  rewrite). Shared schema `@taff/schemas` `collection`; contract schema test.
- Decisions taken (plan mode, no stop), recorded in work-structure.md WS-4:
  - Guests do not read collections, as for teams. The spec said "readers of
    linked projects"; in Taff every non-guest reads every project, so the
    roll-up counts all linked projects that are not archived.
  - A project may sit in several collections; the roll-up counts it once.
  - Archiving is refused while an active collection is inside it; a restore
    needs an active parent.
  - "Risk" is the health of each project's latest update; the forecast risk
    stays on dashboards (it costs a timeline build per project).
  - `collection:manage` is `workspace:manage` or the current lead; no action
    was added to the shared permission list (rule 1).
  - 举措 is outside the bundled CJK font, so Initiative is 专项 / 專項.
- Function map: initiatives "partly" (goal links are W3), portfolios "yes";
  58 yes, 8 partly, 20 no.
- Access, tested with the lowest role at each step: member and guest create
  403, outsider 404; guest list 403 and read 404; member links another's
  collection 403; the lead may not change the lead or archive (403) or move
  under a collection it does not lead (403); a lead demoted to guest loses it
  at once (404); a demoted admin loses create and link (403); a lead who
  leaves the organization is cleared.
- Validation: Rust `tests/collections.rs` (every rule above); `pnpm rust:gate`
  fmt, clippy, 47 test binaries, parity replay and licences; `pnpm test`
  2473 passed, 3 skipped; `pnpm lint`; typecheck of every package;
  `e2e/collections.spec.ts` and `e2e/teams.spec.ts` 6 of 6 in three locales.
  Not run here: `pnpm build`, `perf:budget` (the route is lazy and Today
  imports nothing new) and the rest of the browser suite.
- Found by the compose test before commit: the new Caddy block first used the
  old `api-rs` upstream; it is `taff-api-rs` like every Rust route (PR 176).
- Not done: the release (v0.2.35 with W2) and its deploy need the deploy
  machine and the full `pnpm check`.
- Open decisions: none.
