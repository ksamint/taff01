# 223 · Plan 0005 T2: one timeline over several projects

Owner, 2026-12-19: "Continue with T2".

- Organizations → Timelines (`/orgs/timelines`) shows one read-only Gantt
  for a team, a collection (with its active collections inside it) or up
  to 50 chosen projects. Each project block shows its bars, milestones,
  phases and risk from its own live timeline model and links to it. The
  axis covers the work, fits the width and scrolls past four pixels a day.
- Agents read the same view through `timelines.read` (`tasks:read`);
  catalog 51 tools.
- Rust: `GET /api/timelines` (Caddy → taff-api-rs), no migration, nothing
  stored. Each project reuses `timeline_model` without finance. Function
  map: timeline across several projects now yes (63 yes, 8 partly, 15 no).

Decisions taken (overrule any):
1. Guests read a list of projects (as each project's timeline) but not a
   team's or a collection's timeline (403), as for teams and collections.
2. Archived teams and collections are not offered (404); archived projects
   are left out silently, as are other organizations' projects.
3. Only dependencies inside a project are drawn; a link into another
   project contributes nothing, even when both are shown.
4. People read in their own time zone (as a project timeline); agents in
   the organization's zone. At most 50 projects; `truncated` flags more.

Validation (this container):
- `cargo test -p taff-api --test combined_timeline` (order, archived and
  foreign projects, guests, outsiders, team, nested collection, cross-
  project link, bad input, 405, live change): pass. Full
  `cargo test --workspace` (57 binaries, 89 tests), fmt, clippy: pass.
- `pnpm test`: 2473 passed, 3 skipped. `pnpm lint`, per-package tsc: clean.
- e2e en / zh-CN / zh-HK: timelines 3/3; timeline, plan-baselines,
  collections, teams 24/24; organization-default, -time-zone 6/6.
- Caught here: the first axis ran from today at 14 px a day, so work
  months ahead was scrolled out of view on a phone; fixed as above.

Not run: full e2e, full `pnpm check` (release head), deploy.
Next: T3 (cycles per team).
