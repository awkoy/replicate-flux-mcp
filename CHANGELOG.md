# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.5.0] - 2026-12-12

The first release since 0.4.0 on npm. In 0.4.0 the four `generate_*` tools fail against the real Replicate API with an output validation error; this release fixes that.

### Changed

- **MCP SDK v2.** The server runs on `@modelcontextprotocol/server` 2.5 instead of `@modelcontextprotocol/sdk` 1.x, and serves both 2025-era clients and the 2026-07-28 protocol revision over stdio. Tool names, parameters, defaults and output schemas are unchanged; a test checks them against the v0.4.1 baseline. JSON Schemas are now emitted as draft 2020-12. See [UPGRADE.md](UPGRADE.md).
- **Node.js 22 or later** is required (was 18). SDK v2 needs 20, and Node 20 reached end of life in April 2026.
- The `logging` capability is no longer advertised (MCP logging is deprecated in the 2026-07-28 spec); diagnostics go to stderr.
- The server version in the MCP handshake is read from `package.json`.
- Dependencies: zod 4.6, replicate 1.4, TypeScript 7, shx 0.4.
- **Docker image:** a digest-pinned `node:24-alpine` (was `node:22.12-alpine`), runs as the non-root `node` user, ships `LICENSE`, and installs with `npm ci --omit=dev --ignore-scripts`. The old `--omit-dev` flag was a no-op; dev dependencies were left out only because `NODE_ENV=production` was set.

### Added

- **`Fix:` hints on tool errors.** Replicate HTTP errors (401/403 token, 402 billing, 404 not found, 422 invalid input, 429 rate limit, 5xx) and `model_id` values outside the built-in model lists end with a line that says how to correct the call. A 5xx hint warns that a prediction may already have been created and billed.
- **Cancellation.** A cancelled tool call aborts the pending Replicate request. A request that creates a prediction is allowed to finish, so the id is not lost, and the prediction is then cancelled.
- **Cache hints** for 2026-07-28 clients: the tool, prompt and resource-template lists may be cached for five minutes.
- **`--version` and `--help`**, which work without a token; any other argument exits with code 2.
- Optional prompt arguments now carry their descriptions.
- **`search_models`** tool: model discovery through Replicate's search API (beta).
- **`cancel_prediction`** tool: cancel a running prediction.
- **`edit_image`** tool: instruction-based image editing (Flux Kontext / FLUX.2) that maps the image onto each model's own input field; new `REPLICATE_EDIT_MODEL_ID` env var.
- **`REPLICATE_OUTPUT_DIR`** (optional): generated and edited images, SVGs and model file outputs are also saved locally, and `get_prediction` saves a succeeded prediction's files once (`create_prediction` and `start_prediction` do not save), because Replicate URLs expire after an hour. Results include the saved path (and `saved_path` in structured output). Off by default; a failed save does not fail the call.
- **`start_prediction`** tool: starts any model and returns the prediction id at once, for runs that outlast a tool call; follow up with `get_prediction`.
- **Wait limit for `run_replicate_model`** (`REPLICATE_MAX_WAIT_SECONDS`, default 50, `0` = no limit). A model that has not finished by then returns its prediction id instead of holding the call open; the prediction keeps running.
- **Community models without a version.** `run_replicate_model` and `start_prediction` look up a community model's latest version when `model` has none and name it in the result. Official models still run by name.
- **Local input files** (`REPLICATE_INPUT_DIR`, `REPLICATE_INPUT_MAX_MB`; off by default): an input value of `file://<path>` inside that directory is uploaded to Replicate and replaced by its URL, in `run_replicate_model`, `start_prediction`, `run_model` and `edit_image`.
- **Model output handling in `run_replicate_model` and `run_model`:** files nested inside objects and lists are found, a language model's string pieces are joined into one text when its schema says so, and file types are read from the download.
- `get_prediction` adds a plain-text summary (status, output URLs or error, timing) after the JSON.
- `generate_image` structured output has `urls` when the model returned more than one image; `edit_image` has `saved_path`.
- **More image models** in the built-in list: flux-3.1-image, flux-3-image, flux-2-max, flux-2-pro, flux-2-flex, flux-2-dev, flux-2-klein-4b, flux-2-klein-9b, flux-1.1-pro-ultra, flux-krea-dev, flux-kontext-max. The default is still flux-schnell.
- Image tools send each model only the parameters its Replicate input schema declares and drop values outside its allowed range. The schema is fetched once per model and cached; flux-schnell requests are unchanged.
- Vitest test suite (`npm test`), GitHub Actions CI on Node 22 and 24 with a Docker build, and Dependabot for npm, actions and the base image.
- `docker-compose.yml`, `glama.json`.

### Fixed

- `generate_image`, `generate_multiple_images`, `generate_image_variants` and `generate_svg` put a `URL` object instead of a string into structured output, which fails output validation with real Replicate file outputs; they also broke on models that return a single file.
- With `REPLICATE_MODEL_ALLOWLIST` set, `run_replicate_model` accepted `allowed/model:<version of any other model>` and ran that other model. An explicit version must now belong to the named model.
- `generate_image` with `num_outputs` above 1 returned and saved only the first image although every image is billed; it now returns and saves all of them.
- An empty `REPLICATE_IMAGE_MODEL_ID` or `REPLICATE_SVG_MODEL_ID` was used as a model id and made the tools fail; empty or blank now counts as unset.
- A prediction-creating request is no longer re-sent after a network error, which could create and bill a second prediction.
- `create_prediction` honours client cancellation (polling stops and the Replicate prediction is cancelled) and, when polling times out, returns the prediction id, its status and a `get_prediction` hint instead of "Processing timed out".
- `create_prediction` reports failed, canceled and aborted predictions as tool errors.
- `prediction_list` reports how many predictions it returned and whether more exist; the "page 1 of N" text was wrong.
- The `images://` resource lists images from every supported image model and reports the real MIME type instead of always `image/png`; `svglist://` lists every supported SVG model, skips failed predictions and reports `image/svg+xml`.
- Image MIME type and `format` follow the file the model returned.
- Tool descriptions name the configurable default model instead of always Flux Schnell.

## [0.4.1] and earlier

See the [git history](https://github.com/awkoy/replicate-flux-mcp/commits/main) and [GitHub releases](https://github.com/awkoy/replicate-flux-mcp/releases).
