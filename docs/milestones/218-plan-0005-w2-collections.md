# 218 · Plan 0005 W2: collections of projects

Owner, 2026-12-17: "review pr and continue dev". No PR was open; PR 179
(timeline reads, merged) was reviewed with no defect found.

- An admin creates initiatives and portfolios on `/orgs/collections` (from
  Organizations), nests them up to three levels and names a lead (a person,
  not a guest). The lead renames, changes kind, moves under a collection it
  also leads and links projects; only an admin changes the lead or archives.
  Edits carry a version. Members read; a guest has no collection directory.
- Roll-up over the collection and its active descendants, each project once:
  projects, tasks, done, overdue, projects by latest health update.
- Agents read through the Rust MCP tool `collections.list` (`tasks:read`;
  catalog 45 tools). No write path.
- Rust: migration 0053 (`collections`, `collection_projects`, audited; the
  lead's key clears only the lead), `taff-db` `collections`, routes
  `/api/collections` (Caddy → `taff-api-rs`), contract schema test.
- Decisions taken (no stop), now in work-structure.md WS-4: guests do not
  read collections (as teams); a project may sit in several collections;
  archiving is refused while an active child remains; "risk" is the latest
  health update (forecast risk stays on dashboards); `collection:manage` is
  `workspace:manage` or the current lead, no new shared action (rule 1);
  Initiative is 专项 / 專項 because 举措 is outside the bundled CJK font.
- Function map: initiatives partly (goal links are W3), portfolios yes;
  58 yes, 8 partly, 20 no.
- Access, lowest role each step: member/guest create 403, outsider 404; guest
  list 403, read 404; member links another's collection 403; lead changes
  lead or archives 403, moves under one it does not lead 403; lead demoted to
  guest 404 at once; demoted admin create/link 403; a departed lead is cleared.
- Validation: `tests/collections.rs`; `pnpm rust:gate` (fmt, clippy, 47 test
  binaries, parity, licences); `pnpm test` 2473 passed, 3 skipped; lint;
  typecheck; `e2e/collections.spec.ts` + `e2e/teams.spec.ts` 6/6 in three
  locales. Not run: `pnpm build`, `perf:budget`, the rest of the browser suite.
- Caught before commit by the compose test: the Caddy block first used the
  old `api-rs` upstream; it is `taff-api-rs` like every Rust route (PR 176).
- Not done: the release with W2 and its deploy need the deploy machine and
  the full `pnpm check`.
- Open decisions: none.
