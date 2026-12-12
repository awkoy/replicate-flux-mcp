[![MseeP.ai Security Assessment Badge](https://mseep.net/pr/awkoy-replicate-flux-mcp-badge.png)](https://mseep.ai/app/awkoy-replicate-flux-mcp)

# Replicate Flux MCP

[English](README.md) | [中文](README.zh.md)

[![npm version](https://img.shields.io/npm/v/replicate-flux-mcp)](https://www.npmjs.com/package/replicate-flux-mcp)
[![NPM Downloads](https://img.shields.io/npm/dw/replicate-flux-mcp)](https://www.npmjs.com/package/replicate-flux-mcp)
[![CI](https://github.com/awkoy/replicate-flux-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/awkoy/replicate-flux-mcp/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)
![Node.js 22+](https://img.shields.io/badge/node-%3E%3D22-brightgreen)
![MCP](https://img.shields.io/badge/MCP-stdio-purple)
[![Stars](https://img.shields.io/github/stars/awkoy/replicate-flux-mcp)](https://github.com/awkoy/replicate-flux-mcp/stargazers)

[![Trust Score](https://archestra.ai/mcp-catalog/api/badge/quality/awkoy/replicate-flux-mcp)](https://archestra.ai/mcp-catalog/awkoy__replicate-flux-mcp)
[![LightNow](https://lightnow.ai/badge/io.github.awkoy/replicate-flux-mcp)](https://lightnow.ai/servers/io.github.awkoy/replicate-flux-mcp)

<a href="https://glama.ai/mcp/servers/ss8n1knen8">
  <img width="380" height="200" src="https://glama.ai/mcp/servers/ss8n1knen8/badge" alt="Replicate Flux MCP on Glama" />
</a>

**Replicate Flux MCP** is a [Model Context Protocol](https://modelcontextprotocol.io) server that lets an AI assistant generate and edit images, generate SVGs and run any other model on [Replicate](https://replicate.com). It runs locally over stdio and talks to Replicate with your own API token.

- Text-to-image with [FLUX Schnell](https://replicate.com/black-forest-labs/flux-schnell) by default, or another model from a built-in list (FLUX.1, FLUX.2, FLUX.3, Kontext, Imagen 4, Ideogram v3 Turbo).
- Batches, variants, instruction-based image editing and SVG generation with [Recraft V3 SVG](https://replicate.com/recraft-ai/recraft-v3-svg).
- An escape hatch for any Replicate model, with model search and input-schema lookup.
- Optional local copies of every generated file, since Replicate output URLs expire after an hour.

![Demo](https://github.com/user-attachments/assets/ad6db606-ae3a-48db-a1cc-e1f88847769e)

## Contents

- [Quick start](#quick-start)
- [Client configuration](#client-configuration)
- [Tools](#tools)
- [Models](#models)
- [Environment variables](#environment-variables)
- [Resources](#resources)
- [Prompts](#prompts)
- [Docker](#docker)
- [Development](#development)
- [Troubleshooting](#troubleshooting)
- [Examples](#examples)
- [Contributing](#contributing) · [License](#license) · [Links](#links)

## Quick start

<!-- BEGIN pre-release notice: delete this whole block once a release newer than 0.4.0 is on npm -->
> [!WARNING]
> **The npm package is behind this README.** `npx -y replicate-flux-mcp` installs 0.4.0, the latest release on npm. In 0.4.0, `generate_image`, `generate_multiple_images`, `generate_image_variants` and `generate_svg` fail against the real Replicate API with `Output validation error … Expected string, received object at url`. 0.4.0 also has no `model_id` parameter or model choice, no `run_model`, `edit_image`, `search_models` or `cancel_prediction`, no `--help` / `--version`, and reads only `REPLICATE_API_TOKEN` and `REPLICATE_MODEL_ALLOWLIST`. The fix and everything below are on `main` (*Unreleased* in the [CHANGELOG](CHANGELOG.md)). Until a new release is published, run the server in one of these two ways instead of `npx`; the steps below otherwise apply unchanged.
>
> **From source** (Node.js 22+):
>
> ```bash
> git clone https://github.com/awkoy/replicate-flux-mcp.git
> cd replicate-flux-mcp
> npm ci
> npm run build
> ```
>
> ```json
> {
>   "mcpServers": {
>     "replicate-flux-mcp": {
>       "command": "node",
>       "args": ["/absolute/path/to/replicate-flux-mcp/build/index.js"],
>       "env": { "REPLICATE_API_TOKEN": "r8_your_token" }
>     }
>   }
> }
> ```
>
> **With Docker** (after `docker build -t replicate-flux-mcp .` in the clone):
>
> ```json
> {
>   "mcpServers": {
>     "replicate-flux-mcp": {
>       "command": "docker",
>       "args": ["run", "--rm", "-i", "-e", "REPLICATE_API_TOKEN", "replicate-flux-mcp"],
>       "env": { "REPLICATE_API_TOKEN": "r8_your_token" }
>     }
>   }
> }
> ```
<!-- END pre-release notice -->

1. **Install Node.js 22 or later** (`node --version`).
2. **Get a Replicate API token** at [replicate.com/account/api-tokens](https://replicate.com/account/api-tokens). Every generation is billed to that account, so it needs credit or a payment method ([billing](https://replicate.com/account/billing)).
3. **Add the server to your MCP client.** For Claude Desktop, open *Settings → Developer → Edit Config* (the file is `claude_desktop_config.json`: `~/Library/Application Support/Claude/` on macOS, `%APPDATA%\Claude\` on Windows) and add:

   ```json
   {
     "mcpServers": {
       "replicate-flux-mcp": {
         "command": "npx",
         "args": ["-y", "replicate-flux-mcp"],
         "env": {
           "REPLICATE_API_TOKEN": "r8_your_token"
         }
       }
     }
   }
   ```

4. **Restart the client and ask**, for example: *"Generate an image of a mountain lake at sunset"* or *"Make an SVG icon of a paper plane"*.

Other clients are below. Each one takes the same command (`npx -y replicate-flux-mcp`) and the same environment variables.

## Client configuration

### Claude Code

```bash
claude mcp add replicate-flux-mcp --env REPLICATE_API_TOKEN=r8_your_token -- npx -y replicate-flux-mcp
```

### Cursor

`.cursor/mcp.json` in a project, or `~/.cursor/mcp.json` for every project:

```json
{
  "mcpServers": {
    "replicate-flux-mcp": {
      "command": "npx",
      "args": ["-y", "replicate-flux-mcp"],
      "env": {
        "REPLICATE_API_TOKEN": "r8_your_token"
      }
    }
  }
}
```

### VS Code

`.vscode/mcp.json` (VS Code uses `servers`, not `mcpServers`):

```json
{
  "servers": {
    "replicate-flux-mcp": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "replicate-flux-mcp"],
      "env": {
        "REPLICATE_API_TOKEN": "r8_your_token"
      }
    }
  }
}
```

### Codex

`~/.codex/config.toml`:

```toml
[mcp_servers.replicate]
command = "npx"
args = ["-y", "replicate-flux-mcp"]
env = { REPLICATE_API_TOKEN = "r8_your_token" }
# Generations often take longer than Codex's default 60-second tool timeout.
# For run_replicate_model also raise REPLICATE_MAX_WAIT_SECONDS (default 50), or it returns an id after 50 s.
tool_timeout_sec = 300
```

### Optional settings

Add any [environment variable](#environment-variables) to the `env` block next to the token. For example, to keep copies of generated files and change the default image model:

```json
{
  "mcpServers": {
    "replicate-flux-mcp": {
      "command": "npx",
      "args": ["-y", "replicate-flux-mcp"],
      "env": {
        "REPLICATE_API_TOKEN": "r8_your_token",
        "REPLICATE_OUTPUT_DIR": "~/Pictures/replicate",
        "REPLICATE_IMAGE_MODEL_ID": "black-forest-labs/flux-2-pro"
      }
    }
  }
}
```

### Run from source

```bash
git clone https://github.com/awkoy/replicate-flux-mcp.git
cd replicate-flux-mcp
npm ci
npm run build
```

Then point the client at the build with `"command": "node"` and `"args": ["/absolute/path/to/replicate-flux-mcp/build/index.js"]`, keeping the same `env` block.

### Directories

The server is listed on [Glama](https://glama.ai/mcp/servers/ss8n1knen8). The repository also carries a `smithery.yaml` for Smithery deployments; it passes only the API token.

## Tools

| Tool | What it does | Structured output | Saves files¹ |
| --- | --- | :-: | :-: |
| [`generate_image`](#generate_image) | Text-to-image with the default or a chosen image model | ✓ | ✓ |
| [`generate_multiple_images`](#generate_multiple_images) | One image per prompt, 1–10 prompts in parallel | ✓ | ✓ |
| [`generate_image_variants`](#generate_image_variants) | 2–10 variants of one prompt, by seed or by prompt modifiers | ✓ | ✓ |
| [`generate_svg`](#generate_svg) | Text-to-SVG with Recraft V3 SVG | ✓ | ✓ |
| [`edit_image`](#edit_image) | Edit an existing image with a text instruction | ✓ | ✓ |
| [`create_prediction`](#create_prediction) | Start an image prediction and poll it for about 50 seconds | — | — |
| [`start_prediction`](#start_prediction) | Start any model and return its prediction id at once | ✓ | — |
| [`get_prediction`](#get_prediction) | Status and output of one prediction | — | ✓ |
| [`prediction_list`](#prediction_list) | Recent predictions on the account | — | — |
| [`cancel_prediction`](#cancel_prediction) | Cancel a running prediction | ✓ | — |
| [`search_models`](#search_models) | Find public Replicate models for a task | ✓ | — |
| [`get_model_schema`](#get_model_schema) | A model's input schema and latest version | — | — |
| [`run_replicate_model`](#run_replicate_model) | Run any Replicate model with a raw input | — | ✓ |
| [`run_model`](#run_model) | Run a model from the server's built-in list with a raw input | — | ✓ |

¹ Only when [`REPLICATE_OUTPUT_DIR`](#saving-generated-files) is set.

Common behaviour:

- **Inline images.** The image tools return the picture itself as MCP image content next to its URL. Set `support_image_mcp_response_type: false` if your client cannot display image content.
- **Structured output.** Tools marked ✓ return `structuredContent` matching a declared `outputSchema`, so a client can read URLs and metadata without parsing text.
- **Errors** are tool results with `isError: true`. Replicate HTTP errors (401/403, 402, 404, 409, 422, 429, 5xx) and refused `model_id` values end with a `Fix:` line saying what to change before retrying.
- **Cancellation.** Cancelling a tool call aborts the pending Replicate request. `create_prediction`, `run_replicate_model` and `start_prediction` let the request that creates the prediction finish, so the id is not lost, and then cancel the prediction on Replicate.
- **Progress.** `generate_multiple_images` and `generate_image_variants` send `notifications/progress` when the client passes a `progressToken`.
- **Annotations.** `get_prediction`, `prediction_list`, `get_model_schema` and `search_models` are marked read-only; `cancel_prediction` is marked destructive; the rest create predictions, which are billed.

### Image generation

#### `generate_image`

Generates an image and waits for it.

```typescript
{
  prompt: string;                   // required
  model_id?: string;                // an image model from the built-in list; default REPLICATE_IMAGE_MODEL_ID or flux-schnell
  seed?: number;                    // integer, for reproducible output
  go_fast?: boolean;                // default true (fp8 quantized); false runs bf16
  megapixels?: "1" | "0.25";        // default "1"
  num_outputs?: number;             // 1-4, default 1; every image is returned and billed
  aspect_ratio?: string;            // "1:1" (default), "16:9", "21:9", "3:2", "2:3", "4:5", "5:4", "3:4", "4:3", "9:16", "9:21"
  output_format?: "webp" | "jpg" | "png";  // default "webp"
  output_quality?: number;          // 0-100, default 80; ignored for png
  num_inference_steps?: number;     // 1-4, default 4
  disable_safety_checker?: boolean; // default false
  support_image_mcp_response_type?: boolean; // default true: include the image inline
}
```

Structured output: `{ url, prompt, format, aspect_ratio, seed?, saved_path?, urls? }`. With `num_outputs` above 1, `url` and `saved_path` describe the first image, `urls` lists all of them, and each image gets its own URL line, inline image and saved file.

**Parameters and other models.** The parameters are flux-schnell's own inputs and are sent to it unchanged. For any other model the server fetches the model's input schema from Replicate once per process and sends only the parameters that model declares, dropping values outside its allowed enum or range (the model's default then applies). `prompt` is always sent. If the schema cannot be fetched, the input is sent as is.

#### `generate_multiple_images`

Generates one image per prompt; the prompts run in parallel.

```typescript
{
  prompts: string[];  // required, 1-10 prompts
  // plus model_id, seed, go_fast, megapixels, aspect_ratio, output_format, output_quality,
  // num_inference_steps, disable_safety_checker, support_image_mcp_response_type as in generate_image
}
```

Structured output: `{ images: [{ url, prompt, saved_path? }], format, aspect_ratio }`.

#### `generate_image_variants`

Generates several variants of one prompt.

```typescript
{
  prompt: string;                         // required
  num_variants?: number;                  // 2-10, default 4
  prompt_variations?: string[];           // modifiers, one per variant, e.g. ["in watercolor style", "as an oil painting"]
  variation_mode?: "append" | "replace";  // default "append": "<prompt> <modifier>"; "replace": the modifier alone
  seed?: number;                          // base seed: the variant with variant_index n uses seed + n - 1
  // plus model_id, go_fast, megapixels, aspect_ratio, output_format, output_quality,
  // num_inference_steps, disable_safety_checker, support_image_mcp_response_type as in generate_image
}
```

Without `prompt_variations`, the variants differ only by seed. With them, the number of variants is the smaller of `num_variants` and the number of modifiers.

Structured output: `{ base_prompt, variation_mode, variants: [{ variant_index, url, prompt_used, seed?, saved_path? }], format, aspect_ratio }`; `variation_mode` is `"seed"` when no modifiers were given.

#### `generate_svg`

Generates an SVG with `recraft-ai/recraft-v3-svg` and returns its URL and the SVG markup.

```typescript
{
  prompt: string;  // required
  size?: string;   // default "1024x1024"; also 1365x1024, 1024x1365, 1536x1024, 1024x1536, 1820x1024, 1024x1820,
                   // 1024x2048, 2048x1024, 1434x1024, 1024x1434, 1024x1280, 1280x1024, 1024x1707, 1707x1024
  style?: "any" | "engraving" | "line_art" | "line_circuit" | "linocut";  // default "any"
}
```

Structured output: `{ url, prompt, size, style, svg?, saved_path? }`.

#### `edit_image`

Edits an existing image with a text instruction, such as *"make the sky stormy"*. Editing models name their image input differently (`input_image`, `image`, `input_images`, …), so the server reads the model's input schema and sends the image to the field it declares.

```typescript
{
  prompt: string;                          // required: the edit instruction
  image: string;                           // required: an https:// URL (e.g. an earlier result), a data:image/...;base64 URL, or file://<path> (see Local input files)
  model_id?: string;                       // an editing model; default REPLICATE_EDIT_MODEL_ID or flux-kontext-pro
  aspect_ratio?: string;                   // e.g. "match_input_image", "1:1", "16:9"; omit for the model's default
  output_format?: "webp" | "jpg" | "png";  // omit for the model's default
  seed?: number;
  safety_tolerance?: number;               // 0 (strictest) to 6; not every model accepts the full range
  support_image_mcp_response_type?: boolean; // default true
}
```

An option the model does not declare is skipped and listed in `ignored_options`. A value the model's schema rejects (outside its enum or range) is refused with a `Fix:` line listing what it accepts.

Structured output: `{ url, prompt, model, image_field, format?, aspect_ratio?, seed?, ignored_options?, saved_path? }`.

### Predictions

#### `create_prediction`

Starts an image prediction with the same parameters as `generate_image` (without `support_image_mcp_response_type`) and polls it every 2 seconds, 25 times (about 50 seconds). It returns the prediction as JSON. If the prediction is still running, the result gives its id and says to follow up with `get_prediction`; a failed or cancelled prediction is returned as an error. Useful when a model is too slow for the client's tool timeout.

#### `start_prediction`

Starts any Replicate model and returns the prediction id at once, without waiting for the output. Use it for runs that would outlast the client's tool timeout (video, music, large models, cold starts), then call `get_prediction` with the id until the prediction has finished.

```typescript
{
  model: string;                   // required: "owner/name" or "owner/name:version"
  input: Record<string, unknown>;  // required: the model's input
}
```

The model reference, `REPLICATE_MODEL_ALLOWLIST` and `file://` inputs work as in [`run_replicate_model`](#run_replicate_model).

Structured output: `{ id, status, model?, created_at? }`.

#### `get_prediction`

```typescript
{ predictionId: string }  // required
```

Returns the prediction as JSON, then a plain-text summary: status, output URLs (one per line) or the error, and timing. With `REPLICATE_OUTPUT_DIR` set, the files of a succeeded prediction are saved the first time it is fetched; later calls for the same id report the same paths. A save that failed is tried again on the next call.

#### `prediction_list`

```typescript
{ limit?: number }  // 1-100, default 50
```

Returns the most recent predictions on the account, newest first, and says whether more exist.

#### `cancel_prediction`

```typescript
{ predictionId: string }  // required
```

Cancels a running prediction. A prediction that has already finished is left as it is and its final status is reported.

Structured output: `{ id, status, model? }`.

### Any Replicate model

#### `search_models`

Searches public Replicate models by what they do (for example *"remove background"*) through Replicate's search API, which Replicate marks as beta.

```typescript
{
  query: string;   // required
  limit?: number;  // 1-50, default 20
}
```

Structured output: `{ query, models: [{ model, description?, run_count?, tags?, url? }], collections: [{ slug, name?, description? }] }`. Pass a `model` value to `get_model_schema` and `run_replicate_model`.

#### `get_model_schema`

```typescript
{ model: string }  // required, "owner/name"
```

Returns the model's description, latest version id and OpenAPI input schema.

#### `run_replicate_model`

Runs any model on Replicate with an input you build from its schema.

```typescript
{
  model: string;                          // required: "owner/name" or "owner/name:version"
  input: Record<string, unknown>;         // required: the model's input
  prefer_wait?: number;                   // 1-60, default 60: seconds Replicate holds the first request open; capped by the wait limit below
  return_as?: "url" | "base64" | "both";  // default "url"
}
```

**Versions.** Official models run by name. A community model needs a version, so when `model` has none the server looks up the model's latest version, runs that and names it in the result. The lookup is cached for ten minutes per model.

**Waiting.** The call waits for the output for at most `REPLICATE_MAX_WAIT_SECONDS` (default 50), counted from the start of the call, so the version lookup and file uploads are included. The default stays under the 60-second tool timeout most clients use; if you raise the client's timeout, raise this too (or set `0`), otherwise the call still returns an id after 50 seconds. If the model has not finished by then, the result gives the prediction id instead of the output and the prediction keeps running (and is billed): follow up with `get_prediction`. For runs you expect to be long, use [`start_prediction`](#start_prediction).

**Local files.** With `REPLICATE_INPUT_DIR` set, an input value of `file://<path>` is uploaded to Replicate and replaced by the uploaded file's URL. See [Local input files](#local-input-files).

File outputs are returned according to `return_as`:

- `"url"`: every file as its URL.
- `"both"`: every file as its URL; image files are also returned inline and SVG files as markup.
- `"base64"`: image files inline and SVG files as markup, without the URL; any other file (video, audio, …) as a text line naming its type and URL.

Inline images are limited to PNG, JPEG, GIF and WebP. Files are found anywhere in the output, including inside objects and nested lists. Text and JSON outputs are returned as text; a language model's output, which Replicate delivers as a list of string pieces, is joined into one text when the model's schema marks it that way.

To restrict which models it can run, set `REPLICATE_MODEL_ALLOWLIST` (see [Environment variables](#environment-variables)). With the allowlist set, an explicit version is checked against Replicate first and refused unless it belongs to the named model.

#### `run_model`

Runs a model from the server's built-in list (the image, SVG, video and image-restoration models under [Models](#models)) with a raw input that is sent unchanged.

```typescript
{
  model_id: string;                 // required, from the built-in list
  input?: Record<string, unknown>;  // the model's input
}
```

`run_model` does not check `REPLICATE_MODEL_ALLOWLIST` and has no wait limit; `file://` inputs work as in `run_replicate_model`. Use `run_replicate_model` for anything else.

## Models

| Use | Models | Default |
| --- | --- | --- |
| Image generation (`generate_image`, `generate_multiple_images`, `generate_image_variants`, `create_prediction`) | `black-forest-labs/flux-schnell`, `black-forest-labs/flux-dev`, `black-forest-labs/flux-1.1-pro`, `black-forest-labs/flux-1.1-pro-ultra`, `black-forest-labs/flux-krea-dev`, `black-forest-labs/flux-kontext-pro`, `black-forest-labs/flux-kontext-max`, `black-forest-labs/flux-2-dev`, `black-forest-labs/flux-2-pro`, `black-forest-labs/flux-2-flex`, `black-forest-labs/flux-2-max`, `black-forest-labs/flux-2-klein-4b`, `black-forest-labs/flux-2-klein-9b`, `black-forest-labs/flux-3-image`, `black-forest-labs/flux-3.1-image`, `google/imagen-4`, `ideogram-ai/ideogram-v3-turbo` | `black-forest-labs/flux-schnell` |
| Image editing (`edit_image`) | `black-forest-labs/flux-kontext-pro`, `black-forest-labs/flux-kontext-max`, `black-forest-labs/flux-2-pro`, `black-forest-labs/flux-2-flex`, plus the model set in `REPLICATE_EDIT_MODEL_ID` | `black-forest-labs/flux-kontext-pro` |
| SVG (`generate_svg`) | `recraft-ai/recraft-v3-svg` | `recraft-ai/recraft-v3-svg` |
| `run_model` only, in addition to the above | `minimax/video-01`, `luma/reframe-video`, `topazlabs/video-upscale`, `topazlabs/image-upscale`, `szcho/codeformer`, `tencentarc/gfpgan` | — |
| `run_replicate_model`, `start_prediction` | Any model on Replicate, optionally limited by `REPLICATE_MODEL_ALLOWLIST` | — |

A model outside these lists is refused by the curated tools with the list of allowed ids. The automated tests run against a mocked Replicate client, so how well each listed model works with the shared image parameters has not been checked against the live API; models other than flux-schnell receive only the parameters their schema declares (see [`generate_image`](#generate_image)).

## Environment variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `REPLICATE_API_TOKEN` | yes | Replicate [API token](https://replicate.com/account/api-tokens). The server exits at startup without it. |
| `REPLICATE_IMAGE_MODEL_ID` | no | Default model for the image generation tools. Must be in the built-in image list; another value makes those tools fail until `model_id` is given. Empty or blank counts as unset. Default `black-forest-labs/flux-schnell`. |
| `REPLICATE_SVG_MODEL_ID` | no | Default model for `generate_svg`. Must be in the built-in SVG list, which currently holds only `recraft-ai/recraft-v3-svg`. Empty or blank counts as unset. |
| `REPLICATE_EDIT_MODEL_ID` | no | Default model for `edit_image`. Any `owner/name` is accepted and becomes allowed next to the built-in editing models. Default `black-forest-labs/flux-kontext-pro`. |
| `REPLICATE_MODEL_ALLOWLIST` | no | Comma-separated `owner/name` list of models `run_replicate_model` and `start_prediction` may run, matched without the `:version` part. Unset: any model. Set but empty: none. Read once at startup. |
| `REPLICATE_OUTPUT_DIR` | no | Directory where generated files are also saved. Unset or empty: off. See below. |
| `REPLICATE_INPUT_DIR` | no | Directory from which model inputs may send local files as `file://<path>`. Must be an absolute path or start with `~/`. Unset: off. See [Local input files](#local-input-files). |
| `REPLICATE_INPUT_MAX_MB` | no | Size limit per local input file, in MB. Default 25, at most 100. |
| `REPLICATE_MAX_WAIT_SECONDS` | no | How long `run_replicate_model` waits for the output before it returns the prediction id for `get_prediction`. Default 50; `0` waits without a limit. |

`replicate-flux-mcp --help` (or `-h`) lists the same variables and `--version` (or `-v`) prints the version; neither needs a token. Only the first argument is read: if it is anything other than these four, the server prints usage and exits with code 2 without starting.

### Saving generated files

Replicate deletes output files about an hour after a prediction. With `REPLICATE_OUTPUT_DIR` set, `generate_image`, `generate_multiple_images`, `generate_image_variants`, `generate_svg`, `edit_image`, `run_replicate_model` and `run_model` also write each output file to that directory, and `get_prediction` saves the files of a succeeded prediction the first time it is fetched (`create_prediction` and `start_prediction` do not save).

- A leading `~` means the home directory; a relative path is resolved against the server's working directory, so prefer an absolute path. The directory is created if needed.
- Files are named `<timestamp>-<tool>-<random>.<ext>` and never overwrite an existing file. Nothing from the prompt or the output URL becomes part of the path.
- Only files hosted on `replicate.delivery` (or inline `data:` URIs) are downloaded.
- The result shows `Saved to: <path>` and, for tools with structured output, `saved_path`. A failed save adds a note instead and does not fail the call, since the generation has already been billed.

### Local input files

Off by default. With `REPLICATE_INPUT_DIR` set, `run_replicate_model`, `start_prediction`, `run_model` and `edit_image` accept `file://<path>` as an input value. The server uploads that file to Replicate through its Files API and sends the model the uploaded file's URL. Replicate keeps uploaded files for about 24 hours.

- `REPLICATE_INPUT_DIR` must be an absolute path or start with `~/`. `/`, the home directory and the directories above it are refused, because the setting lets a tool call send any file inside the directory to Replicate.
- The marker must be the whole value: `"image": "file:///data/in/photo.png"`. Write spaces as `%20`. A value that merely contains `file://` is sent as text.
- Only regular files inside the directory are read. Paths that leave it, symlinks that point outside it and files with more than one hard link are refused.
- A file larger than `REPLICATE_INPUT_MAX_MB` is refused. One call may send at most 16 files.
- If an upload or the prediction request fails after some files were uploaded, those files stay on your Replicate account until Replicate removes them.
- Without `REPLICATE_INPUT_DIR`, a `file://<path>` value is refused with an error instead of being sent to the model as text.

## Resources

Resource templates for browsing the account's prediction history:

| URI | Lists | Reading one returns |
| --- | --- | --- |
| `images://{id}` | Succeeded predictions from the built-in image models (and `REPLICATE_IMAGE_MODEL_ID`) whose output still exists | The image |
| `svglist://{id}` | Succeeded predictions from the SVG model | The SVG markup |
| `predictions://{id}` | Every prediction on the account | The prediction as JSON |

Listing walks the account's whole prediction history, so it can be slow on a busy account. After Replicate has removed a prediction's output, reading it returns a text note instead.

## Prompts

Prompt templates for clients that support MCP prompts. Each one asks the model to call `generate_image` or `generate_svg` with suitable settings.

| Prompt | Produces | Arguments |
| --- | --- | --- |
| `logo` | A brand or product logo (1:1, png) | `brand`, `style?`, `palette?` |
| `portrait` | A photoreal portrait (3:4, jpg) | `subject`, `mood?`, `lens?` |
| `svg-icon` | A single-concept vector icon | `concept`, `style?` |
| `product-shot` | Studio product photography (1:1, jpg) | `product`, `surface?` |
| `isometric-diagram` | An isometric technical illustration (16:9, png) | `subject`, `emphasis?` |

## Docker

No image is published; build it from the repository:

```bash
docker build -t replicate-flux-mcp .
docker run --rm -i -e REPLICATE_API_TOKEN=r8_your_token replicate-flux-mcp
# or: REPLICATE_API_TOKEN=r8_your_token docker compose run --rm replicate-flux-mcp
```

To use the image from an MCP client, run it with `-i` and pass the token through:

```json
{
  "mcpServers": {
    "replicate-flux-mcp": {
      "command": "docker",
      "args": ["run", "--rm", "-i", "-e", "REPLICATE_API_TOKEN", "replicate-flux-mcp"],
      "env": { "REPLICATE_API_TOKEN": "r8_your_token" }
    }
  }
}
```

The image is built from a digest-pinned `node:24-alpine`, contains only production dependencies and runs as the non-root `node` user. `REPLICATE_OUTPUT_DIR` is a path inside the container, so mount a directory that user can write to, for example `-e REPLICATE_OUTPUT_DIR=/data/outputs -v "$PWD/outputs:/data/outputs"`.

## Development

```bash
npm ci             # install exactly what package-lock.json pins
npm run build      # compile to build/
npm run watch      # recompile on change
npm test           # Vitest suite (needs a build first)
```

To try the server by hand with the [MCP Inspector](https://github.com/modelcontextprotocol/inspector) and your own token:

```bash
npx @modelcontextprotocol/inspector -e REPLICATE_API_TOKEN=r8_your_token node build/index.js
```

(`npm run inspector` does the same with a placeholder token, so tool calls fail until you put a real one in the script or the Inspector UI.)

### Tests

`npm test` runs the suite in `tests/` against a mocked Replicate client; nothing in it calls Replicate.

- `server.test.ts`: an in-memory MCP client checks that tool names, parameters, types, enums, defaults and bounds still match the baseline recorded before the SDK v2 migration (`tests/fixtures/tool-inputs.v0.4.1.json`, named after the `package.json` version of the time; 0.4.1 was never published to npm), and covers tool calls and errors.
- `stdio.test.ts`: starts `build/index.js` over stdio with a dummy token and talks to it as a 2025-era client and as a 2026-07-28 client.
- `newTools.test.ts`, `modelInput.test.ts`, `saveOutput.test.ts`, `polling.test.ts`: `search_models`, `cancel_prediction`, `edit_image`, schema-based input filtering, `REPLICATE_OUTPUT_DIR` and `create_prediction` polling.
- `cli.test.ts`, `errors.test.ts`: `--version` / `--help` (including that `--help` lists every environment variable in this README) and the `Fix:` hints.

### CI

GitHub Actions (`.github/workflows/ci.yml`) runs `npm ci --ignore-scripts`, `npm audit --omit=dev`, the build and the tests on Node 22 and 24, and builds the Docker image with a `--version` smoke test. Dependabot updates npm packages (releases at least 7 days old), the SHA-pinned actions and the base image digest.

### Stack

[MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) v2 (`@modelcontextprotocol/server`), the [`replicate`](https://www.npmjs.com/package/replicate) client, zod 4 and TypeScript. The server answers both 2025-era clients (`initialize`) and clients on the 2026-07-28 protocol revision over stdio, does not advertise the `logging` capability and writes diagnostics to stderr. Upgrading from the SDK v1 build is covered in [UPGRADE.md](UPGRADE.md).

## Troubleshooting

Tool errors end with a `Fix:` line when the cause is known; it is meant for the model as much as for you. The server's own messages go to stderr, which most clients show in their MCP log.

- **The server does not start.** `REPLICATE_API_TOKEN` is missing from the client's `env` block (the log says so), or the client's Node.js is older than 22. GUI clients may use a different Node than your terminal.
<!-- pre-release notice: delete this item together with the block under Quick start -->
- **`Output validation error … Expected string, received object at url`, or a tool or option from this README is missing.** `npx` is running the 0.4.0 npm release; see the notice under [Quick start](#quick-start).
- **401 or 403.** The token is wrong or revoked. Create a new one and restart the client.
- **402 Payment Required.** The Replicate account has no credit or payment method. Add one at [replicate.com/account/billing](https://replicate.com/account/billing).
- **`model_id ... is not allowed`.** The model is not in the [built-in list](#models) for that tool. Use `run_replicate_model` for other models.
- **422.** The model rejected its input. Check it with `get_model_schema`.
- **429.** Rate limit. Wait, and prefer one `generate_multiple_images` call over many parallel `generate_image` calls.
- **The client times out on a slow model.** The generation tools wait for the prediction to finish, and some clients give up first (Codex after 60 seconds by default). Raise the client's tool timeout, or use `create_prediction` and then `get_prediction`; `cancel_prediction` stops a prediction you no longer need. A timed-out call may still have created a billed prediction, so check `prediction_list` before retrying.
- **An image URL no longer works.** Replicate output URLs expire after about an hour. Set `REPLICATE_OUTPUT_DIR` to keep copies.
- **The image does not show in the chat.** Pass `support_image_mcp_response_type: false` to get only the URL if the client cannot render image content.
- **The safety filter blocked a result.** Rephrase the prompt.

## Examples

| Multiple prompts | Prompt variants |
|-----------------|-----------------|
| ![Multiple prompts example: "A serene mountain lake at sunset", "A bustling city street at night", "A peaceful garden in spring"](https://github.com/user-attachments/assets/e5ac56d2-bfbb-4f33-938c-a3d7bffeee60) | ![Variants example: Base prompt "A majestic castle" with modifiers "in watercolor style", "as an oil painting", "with gothic architecture"](https://github.com/user-attachments/assets/8ebe5992-4803-4bf3-a82a-251135b0698a) |

`generate_multiple_images`, three different images at once:

```json
{
  "prompts": [
    "A red sports car on a mountain road",
    "A blue sports car on a beach",
    "A vintage sports car in a city street"
  ]
}
```

`generate_image_variants`, four seeds of one prompt (seeds 42–45):

```json
{
  "prompt": "A futuristic city skyline at night",
  "num_variants": 4,
  "seed": 42
}
```

`generate_image_variants`, one variant per style modifier:

```json
{
  "prompt": "A character portrait",
  "prompt_variations": ["in anime style", "in watercolor style", "in oil painting style", "as a 3D render"]
}
```

`edit_image` on an earlier result:

```json
{
  "prompt": "Make it a snowy winter night",
  "image": "https://replicate.delivery/.../output.webp"
}
```

## Contributing

Contributions are welcome. Fork the repository, create a branch, run `npm run build && npm test`, and open a pull request. For bugs and feature requests, open a [GitHub issue](https://github.com/awkoy/replicate-flux-mcp/issues).

## License

MIT, see [LICENSE](LICENSE).

## Links

- [Model Context Protocol](https://modelcontextprotocol.io)
- [Replicate documentation](https://replicate.com/docs)
- [Replicate: try for free](https://replicate.com/collections/try-for-free)
- [Changelog](CHANGELOG.md) · [Upgrade notes](UPGRADE.md)
- Author: [Yaroslav Boiko](https://yaroslavboiko.com)
