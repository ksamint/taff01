# 209 · Audit mode as a separate module

- Owner: audit mode should be as light as possible, Rust and TypeScript, a
  separate module that does not affect the normal service.
- Before: every user's `common.json` carried the panel's strings (about
  1.7 KB per locale), the shared search dialog imported the audit map helpers,
  and the Next web server held `/admin/audit-map` with the 46 KB map in its
  server bundle, behind the admin proxy check.
- After:
  - The Rust API module `audit_map` serves `/api/admin/audit-map` from bytes
    compiled into the binary (`backend/crates/taff-api/assets/audit-map.json`,
    written by `pnpm arch:map`). It reads only the caller's own user row, and
    returns an empty 404 to anyone who is not a system administrator. Caddy
    and the local rewrites send the path to api-rs; the web server has no
    audit route and the proxy no audit matcher.
  - The panel's code, styles and strings (`locales/<locale>/audit.json`)
    load only in the admin-only chunk. Shared code keeps the command name and
    shortcut (`apps/web/src/lib/audit-command.ts`, no imports);
    `common.json` keeps one command label.
- Tests: `backend/crates/taff-api/tests/audit_map.rs` (admin gets the map;
  member, forged cookie, unknown session and no session get an empty 404);
  architecture test that panel code and strings stay out of shared files;
  `e2e/audit-panel.spec.ts` passed in en, zh-CN and zh-HK.
- Spec: architecture-tooling.md TT-9.12 updated.
- Open decisions: none.
