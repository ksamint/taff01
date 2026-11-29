# ADR 0034 · Put the Rust API in front of MCP

Status: accepted for Plan 0004 A1b.

## Context

The Rust API will answer a small set of agent reads as later tasks move them
over. Clients already use two MCP transports, OAuth discovery, rate-limit
responses and image tools that can take seconds to finish.

## Decision

Taff's Caddyfile sends `/mcp` and its subpaths to the Rust API. The front
streams each HTTP request and response to and from the existing Node API.
Each connection uses its own HTTP framing. Node still authenticates,
applies the limiter, selects the protocol and writes each call log once.

`MCP_UPSTREAM_URL` points at the internal Node HTTP origin already reachable
through the Taff network. Authorization and resource discovery stay with
Node. Legacy and modern replay compare the front with direct Node, including
the bearer challenge, rate limits and image results.

## Consequences

Later tasks can take over a tool at this boundary. Removing the dedicated
Caddy matcher immediately restores the existing Node path, with the same
token, database and rate-limit state. A failed upstream connection returns
HTTP 502.
