# 212 · Plan 0006 G1: agent memory

- People propose short notes (1–500 characters) for one agent on its page.
  Members' notes wait; the agent's supervisor or an organization admin
  (`grant:decide`) approves, edits or forgets them, and their own notes are
  saved approved. A proposer withdraws a waiting note. Guests read only.
- Agents read only their own approved notes through the new Rust MCP read
  tool `agents.memory.list` (catalog 43 tools). Agents have no write path.
- Rust: table `agent_memories` (migration 0050, audited), `taff-db`
  `agent_memory`, routes `/api/agent-memory` (Caddy → api-rs; local rewrite).
  Shared schema `@taff/schemas` `agent-memory`; contract schema test.
- Screen: a Memory section on the agent page, loaded with that page only;
  realtime family `agent-memory`.
- Tests: `backend/crates/taff-api/tests/agent_memory.rs` (roles, invalid
  input, foreign origin, withdraw, supervisor loss, audit);
  `e2e/agent-memory.spec.ts` (member proposes, agent sees nothing, admin
  approves, agent reads it, member's page updates) in en, zh-CN and zh-HK.
- Test-only `apps/api` changes under the plan 0005/0006 exception: the A1c
  fixture is pinned to its four scoped reads; the MCP smoke round-trip passes
  only `workspaceId` to agent-scoped reads.
- Spec: agent-access.md AM-1. Function map: `agent-memory-carries-across`
  is now "partly" (agent-written proposals need a write tool).
- Open decision: may an agent propose its own notes through an MCP write tool
  (proposals still wait for a person)?
