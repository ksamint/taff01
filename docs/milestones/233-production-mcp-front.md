# 233 · Verify the production MCP front at startup

The local production launcher expected a Node MCP route even when Next
sent MCP to Rust. It now compares all ordered API, MCP and OAuth rewrites
to the shared TypeScript builder. A stale origin, missing or reordered rule
or differing Rust setting prevents startup. The production service graph
and authentication rules are unchanged.

The previous clean run reached the production stack after 519 browser passes
and three skips. Its preflight failed before SSR. The corrected preflight
matches all 57 entries of that built manifest. Sixteen routing and gate tests,
lint and TypeScript checks passed. No release or deployment.

The release checklist now derives the expected catalog from the configured
front by default. All three production SSR checks and 28 non-MCP checklist
cases passed. After correcting the client expectation, all four MCP checklist
cases passed against the production-mode stack.
