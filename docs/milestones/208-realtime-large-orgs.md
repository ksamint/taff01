# 208 · Realtime in large organizations

- Measured on the demo organization grown to 2,000 tasks, dev server: a task
  created in one browser took about 1.8 s to appear in another (the realtime
  e2e allows 1 s). The server was not the cause: the full task list (825 KB)
  is served in about 40 ms. The browser refreshed in batches and held every
  new change until the whole batch settled, and one read in that batch, the
  cross-organization brief, takes 2.4–3.4 s for a person in 280 organizations.
- Fix (`apps/web/src/lib/realtime.ts`): refresh per query. A change refreshes
  every idle query at once; a read already in flight is joined and read once
  more when it settles. Bursts still coalesce, nothing reads while a write is
  pending, and revoked sessions drop trailing reads.
- Result: 310–420 ms from create to visible at 2,000 tasks;
  `e2e/realtime.spec.ts` passes in en, zh-CN and zh-HK on that organization.
- Correction: the earlier note that Today redraws the whole list was wrong.
  Today shows 20 undated tasks, newest first; only "Show more" draws them all
  (about 1.9 s for 2,000 rows in dev mode).
- Spec: runtime.md RT-3.1 updated, RT-3.4 added.
- Follow-up, not done: the cross-organization brief issues several queries
  per organization in sequence (`packages/core/src/assistant.ts`
  `loadSource`), about 3 s for 280 organizations. Batch it in the Rust port.
