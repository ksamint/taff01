# 193 · Plan 0004 · Read-only Rust agent principal

- Rust authenticates an agent bearer against the peppered token hash and
  resolves the current member, scopes, capabilities and review policy for a
  requested or default workspace. The resolver uses the stored grant for
  personal tokens and the bound workspace for OAuth.
- Authentication failure and workspace refusal stay distinct. Rust checks
  live revocation, expiry, archives and materialized organization grants.
  A1c is the first planned consumer of this internal resolver.
- The [TypeScript replay](../../scripts/replay/agent-access-parity.mts) compares
  Node and Rust against a disposable migrated PostgreSQL database. It covers
  grant revoke and restore, scope narrowing, capability denial, archived
  home and target workspaces, organization grant materialization, personal
  workspaces and OAuth access expiry.
- The Rust step of `pnpm check --only rust --allow-dirty` passed, including
  26 parity cases with zero differences. Lint, typecheck and architecture
  generation checks passed.
- [Agent access spec](../spec/agent-access.md) and the architecture map include
  the resolver. The next consumer is A1c after the standalone A1b proxy.
