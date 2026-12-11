# Upgrade notes

## MCP SDK v1 → v2 (current)

The server runs on `@modelcontextprotocol/server` 2.x, the stable line of the
MCP TypeScript SDK. The v1 package (`@modelcontextprotocol/sdk`, last used here
at 1.32.2) is a maintenance line that stops at the 2025-11-25 spec.

| Package                        | Before                             | Now                                   |
| ------------------------------ | ---------------------------------- | ------------------------------------- |
| MCP SDK                        | `@modelcontextprotocol/sdk` ^1.29  | `@modelcontextprotocol/server` ^2.5.0 |
| `zod`                          | ^4.6.7                             | ^4.6.7 (v2 needs zod ≥ 4.2)           |
| Node.js (`engines`)            | >= 18                              | >= 22 (SDK v2 needs 20; Node 20 is EOL since April 2026, CI tests 22 and 24) |

What changed in `src/`:

- **Serving**: `server.connect(new StdioServerTransport())` → `serveStdio(createServer)`.
  The server is now built by a factory (`src/server/index.ts`) instead of a
  module-level singleton; `registerAllTools/Resources/Prompts` take the server
  as an argument. One factory serves both 2025-era clients (`initialize`) and
  the 2026-07-28 protocol revision.
- **Schemas**: `inputSchema` / `outputSchema` / `argsSchema` are `z.object(...)`
  schemas. Raw-shape records are a deprecated overload in v2.
- **Handler context**: `RequestHandlerExtra` → `ServerContext`
  (`extra._meta` → `ctx.mcpReq._meta`, `extra.sendNotification` → `ctx.mcpReq.notify`).
- **Cancellation**: `ctx.mcpReq.signal` is passed to `replicate.run`, so a
  cancelled tool call stops waiting on the prediction.
- **Errors**: `McpError` / `ErrorCode` → `ProtocolError` / `ProtocolErrorCode`.
- **Logging**: the `logging` capability and `sendLoggingMessage` are gone
  (deprecated by SEP-2577 in the 2026-07-28 spec); the server logs to stderr.
- **Server info**: `title` and `websiteUrl` are set.

Wire-level differences a client can observe:

- Tool names, parameters, defaults and output schemas are unchanged. JSON
  Schemas are now emitted as draft 2020-12 instead of draft-07.
- Optional prompt arguments now carry their descriptions.
- The `logging` capability is no longer advertised.

Verify with `npm run build && npm test` (Vitest: in-memory and stdio tests,
interface check against the v0.4.1 baseline, no Replicate calls) and
`npm audit`.

Reference: <https://ts.sdk.modelcontextprotocol.io/v2/migration/upgrade-to-v2>

## Earlier

- 0.4.x: SDK 1.7 → 1.29 (`registerTool` / `registerResource` / `registerPrompt`,
  output schemas, annotations), zod 3 → 4, `run_replicate_model` and
  `get_model_schema` tools, `REPLICATE_MODEL_ALLOWLIST`. See git history for
  the full guide that used to live in this file.
