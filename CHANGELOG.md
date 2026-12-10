# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- **MCP SDK v2.** The server runs on `@modelcontextprotocol/server` 2.5 instead of `@modelcontextprotocol/sdk` 1.x, and serves both 2025-era clients and the 2026-07-28 protocol revision over stdio. Tool names, parameters, defaults and output schemas are unchanged; a test checks them against the v0.4.1 baseline. JSON Schemas are now emitted as draft 2020-12. See [UPGRADE.md](UPGRADE.md).
- **Node.js 22 or later** is required (was 18). SDK v2 needs 20, and Node 20 reached end of life in April 2026.
- The `logging` capability is no longer advertised (MCP logging is deprecated in the 2026-07-28 spec); diagnostics go to stderr.
- The server version in the MCP handshake is read from `package.json`.
- Dependencies: zod 4.6, replicate 1.4, TypeScript 7, shx 0.4.
- **Docker image:** a digest-pinned `node:24-alpine` (was `node:22.12-alpine`), runs as the non-root `node` user, ships `LICENSE`, and installs with `npm ci --omit=dev --ignore-scripts`. The old `--omit-dev` flag was a no-op; dev dependencies were left out only because `NODE_ENV=production` was set.

### Added

- **`Fix:` hints on tool errors.** Replicate HTTP errors (401/403 token, 402 billing, 404 not found, 422 invalid input, 429 rate limit, 5xx) and model-allowlist refusals end with a line that says how to correct the call. A 5xx hint warns that a prediction may already have been created and billed.
- **Cancellation.** A cancelled tool call aborts the pending Replicate request.
- **Cache hints** for 2026-07-28 clients: the tool, prompt and resource-template lists may be cached for five minutes.
- **`--version` and `--help`**, which work without a token; any other argument exits with code 2.
- Optional prompt arguments now carry their descriptions.
- Vitest test suite (`npm test`), GitHub Actions CI on Node 22 and 24 with a Docker build, and Dependabot for npm, actions and the base image.
- `docker-compose.yml`, `glama.json`.

## [0.4.1] and earlier

See the [git history](https://github.com/awkoy/replicate-flux-mcp/commits/main) and [GitHub releases](https://github.com/awkoy/replicate-flux-mcp/releases).
