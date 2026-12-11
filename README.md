[![MseeP.ai Security Assessment Badge](https://mseep.net/pr/awkoy-replicate-flux-mcp-badge.png)](https://mseep.ai/app/awkoy-replicate-flux-mcp)

# Replicate Flux MCP

[English](README.md) | [中文](README.zh.md)

![MCP Compatible](https://img.shields.io/badge/MCP-Compatible-blue)
![License](https://img.shields.io/badge/license-MIT-green)
![TypeScript](https://img.shields.io/badge/TypeScript-4.9+-blue)
![Model Context Protocol](https://img.shields.io/badge/MCP-Enabled-purple)

[![Trust Score](https://archestra.ai/mcp-catalog/api/badge/quality/awkoy/replicate-flux-mcp)](https://archestra.ai/mcp-catalog/awkoy__replicate-flux-mcp)
[![LightNow](https://lightnow.ai/badge/io.github.awkoy/replicate-flux-mcp)](https://lightnow.ai/servers/io.github.awkoy/replicate-flux-mcp)
![NPM Downloads](https://img.shields.io/npm/dw/replicate-flux-mcp)
![Stars](https://img.shields.io/github/stars/awkoy/replicate-flux-mcp)

<a href="https://glama.ai/mcp/servers/ss8n1knen8">
  <img width="380" height="200" src="https://glama.ai/mcp/servers/ss8n1knen8/badge" />
</a>

**Replicate Flux MCP** is an advanced Model Context Protocol (MCP) server that empowers AI assistants to generate high-quality images and vector graphics. By default it uses [black-forest-labs/flux-schnell](https://replicate.com/black-forest-labs/flux-schnell) for raster images and [recraft-ai/recraft-v3-svg](https://replicate.com/recraft-ai/recraft-v3-svg) for SVG output. You can override the curated image/SVG models through environment variables, and image tools also accept a per-call `model_id` override from the built-in allowlist.

## 📑 Table of Contents

- [Getting Started & Integration](#-getting-started--integration)
  - [Setup Process](#setup-process)
  - [Cursor Integration](#cursor-integration)
  - [Claude Desktop Integration](#claude-desktop-integration)
  - [Smithery Integration](#smithery-integration)
- [Glama.ai Integration](#glamaai-integration)
- [Codex Integration](#codex-integration)
- [Features](#-features)
- [Documentation](#-documentation)
  - [Available Tools](#available-tools)
  - [Available Resources](#available-resources)
  - [Available Prompts](#available-prompts)
  - [Structured Output](#structured-output)
  - [Environment Variables](#environment-variables)
- [Development](#-development)
  - [Testing](#testing)
  - [CI and Docker](#ci-and-docker)
  - [Command-line flags](#command-line-flags)
- [Technical Details](#-technical-details)
- [Troubleshooting](#-troubleshooting)
- [Contributing](#-contributing)
- [License](#-license)
- [Resources](#-resources)
- [Examples](#-examples)

## 🚀 Getting Started & Integration

### Setup Process

1. **Obtain a Replicate API Token**
   - Sign up at [Replicate](https://replicate.com/)
   - Create an API token in your account settings

2. **Choose Your Integration Method**
   - Follow one of the integration options below based on your preferred MCP client

3. **Ask Your AI Assistant to Generate an Image**
   - Simply ask naturally: "Can you generate an image of a serene mountain landscape at sunset?"
   - Or be more specific: "Please create an image showing a peaceful mountain scene with a lake reflecting the sunset colors in the foreground"

4. **Explore Advanced Features**
   - Try different parameter settings for customized results
   - Experiment with SVG generation using `generate_svg`
   - Use batch image generation or variant generation features

### Cursor Integration

#### Method 1: Using mcp.json

1. Create or edit the `.cursor/mcp.json` file in your project directory:

```json
{
  "mcpServers": {
    "replicate-flux-mcp": {
      "command": "env REPLICATE_API_TOKEN=YOUR_TOKEN npx",
      "args": ["-y", "replicate-flux-mcp"]
    }
  }
}
```

2. Replace `YOUR_TOKEN` with your actual Replicate API token
3. Restart Cursor to apply the changes

#### Method 2: Manual Mode

1. Open Cursor and go to Settings
2. Navigate to the "MCP" or "Model Context Protocol" section
3. Click "Add Server" or equivalent
4. Enter the following command in the appropriate field:

```
env REPLICATE_API_TOKEN=YOUR_TOKEN npx -y replicate-flux-mcp
```

5. Replace `YOUR_TOKEN` with your actual Replicate API token
6. Save the settings and restart Cursor if necessary

### Claude Desktop Integration

1. Create or edit the `mcp.json` file in your configuration directory:

```json
{
  "mcpServers": {
    "replicate-flux-mcp": {
      "command": "npx",
      "args": ["-y", "replicate-flux-mcp"],
      "env": {
        "REPLICATE_API_TOKEN": "YOUR TOKEN"
      }
    }
  }
}
```

2. Replace `YOUR_TOKEN` with your actual Replicate API token
3. Restart Claude Desktop to apply the changes

### Smithery Integration

This MCP server is available as a hosted service on Smithery, allowing you to use it without setting up your own server.

1. Visit [Smithery](https://smithery.ai/) and create an account if you don't have one
2. Navigate to the [Replicate Flux MCP server page](https://smithery.ai/server/@awkoy/replicate-flux-mcp)
3. Click "Add to Workspace" to add the server to your Smithery workspace
4. Configure your MCP client (Cursor, Claude Desktop, etc.) to use your Smithery workspace URL

For more information on using Smithery with your MCP clients, visit the [Smithery documentation](https://smithery.ai/docs).

### Glama.ai Integration

This MCP server is also available as a hosted service on Glama.ai, providing another option to use it without local setup.

1. Visit [Glama.ai](https://glama.ai/) and create an account if you don't have one
2. Go to the [Replicate Flux MCP server page](https://glama.ai/mcp/servers/ss8n1knen8)
3. Click "Install Server" to add the server to your workspace
4. Configure your MCP client to use your Glama.ai workspace

For more information, visit the [Glama.ai MCP servers documentation](https://glama.ai/mcp/servers).

### Codex Integration

Add the server to `~/.codex/config.toml`:

```toml
[mcp_servers.replicate]
command = "npx"
args = ["-y", "replicate-flux-mcp"]
env = { REPLICATE_API_TOKEN = "your-replicate-api-token", REPLICATE_IMAGE_MODEL_ID = "your-image-model-id", REPLICATE_SVG_MODEL_ID = "your-svg-model-id" }
startup_timeout_sec = 30_000
```

Replace the env values as needed. If you omit `REPLICATE_IMAGE_MODEL_ID` / `REPLICATE_SVG_MODEL_ID`, the server uses `black-forest-labs/flux-schnell` for images and `recraft-ai/recraft-v3-svg` for SVGs.

Curated tools validate model overrides against built-in allowlists:

- **Image generation**: `black-forest-labs/flux-schnell` (default), `black-forest-labs/flux-dev`, `black-forest-labs/flux-1.1-pro`, `black-forest-labs/flux-1.1-pro-ultra`, `black-forest-labs/flux-krea-dev`, `black-forest-labs/flux-kontext-pro`, `black-forest-labs/flux-kontext-max`, `black-forest-labs/flux-2-dev`, `black-forest-labs/flux-2-pro`, `black-forest-labs/flux-2-flex`, `black-forest-labs/flux-2-max`, `black-forest-labs/flux-2-klein-4b`, `black-forest-labs/flux-2-klein-9b`, `black-forest-labs/flux-3-image`, `black-forest-labs/flux-3.1-image`, `google/imagen-4`, `ideogram-ai/ideogram-v3-turbo`
- **Image editing (`edit_image`)**: `black-forest-labs/flux-kontext-pro` (default), `black-forest-labs/flux-kontext-max`, `black-forest-labs/flux-2-pro`, `black-forest-labs/flux-2-flex`
- **SVG generation**: `recraft-ai/recraft-v3-svg`
- **Legacy `run_model` extras**: `minimax/video-01`, `luma/reframe-video`, `topazlabs/video-upscale`, `topazlabs/image-upscale`, `szcho/codeformer`, `tencentarc/gfpgan`

The image tools' parameters follow `flux-schnell`. For any other model the server reads that model's input schema from Replicate (one extra metadata request per model per server process) and sends only the parameters the model declares.

## 🌟 Features

- **🖼️ High-Quality Image Generation** — Flux Schnell raster images by default, with environment-variable and per-tool image model overrides.
- **🎨 Vector Graphics** — Recraft V3 SVG for logos, icons, and diagrams.
- **📊 Batch + Variants** — Generate N images from N prompts or N variants of one prompt (seed-based or prompt-modifier-based).
- **🧩 Arbitrary Replicate Models** — `run_replicate_model` escape hatch accepts any `owner/name[:version]` reference, with `get_model_schema` introspection for the OpenAPI input schema. Optional allowlist via `REPLICATE_MODEL_ALLOWLIST`.
- **📦 Structured Output** — Every `generate_*` tool returns machine-readable `structuredContent` alongside human-readable content, matching a per-tool `outputSchema` (URL, prompt, format, aspect ratio, per-variant seed, etc).
- **⏳ Progress Notifications** — Batch and variant generation emit `notifications/progress` for clients that opt in via `progressToken`, so long runs aren't black-boxed.
- **💬 Curated Prompts** — 5 ready-made prompt templates (`logo`, `portrait`, `svg-icon`, `product-shot`, `isometric-diagram`) surfaced in Claude Desktop's slash palette and Cursor's `@`-menu.
- **🏷️ Proper Tool Annotations** — `readOnlyHint` / `destructiveHint` / `openWorldHint` / `idempotentHint` set correctly so clients can reason about safety and cost.
- **🪵 Structured Logging** — Server-side errors travel over `notifications/message` instead of stderr.
- **🔌 Universal MCP Compatibility** — MCP protocol 2025-11-25; works with Claude Desktop, Cursor, Cline, Zed, and any spec-compliant client.
- **🔍 Generation History** — Browse past runs through `imagelist`, `svglist`, and `predictionlist` resources.

## 📚 Documentation

### Available Tools

#### `generate_image`

Generates an image based on a text prompt using the configured image model (allowlist only).

```typescript
{
  prompt: string;                // Required: Text description of the image to generate
  model_id?: string;             // Optional: Override image model (allowlist only)
  seed?: number;                 // Optional: Random seed for reproducible generation
  go_fast?: boolean;             // Optional: Run faster predictions with optimized model (default: true)
  megapixels?: "1" | "0.25";     // Optional: Image resolution (default: "1")
  num_outputs?: number;          // Optional: Number of images to generate (1-4) (default: 1)
  aspect_ratio?: string;         // Optional: Aspect ratio (e.g., "16:9", "4:3") (default: "1:1")
  output_format?: string;        // Optional: Output format ("webp", "jpg", "png") (default: "webp")
  output_quality?: number;       // Optional: Image quality (0-100) (default: 80)
  num_inference_steps?: number;  // Optional: Number of denoising steps (1-4) (default: 4)
  disable_safety_checker?: boolean; // Optional: Disable safety filter (default: false)
  support_image_mcp_response_type?: boolean; // Optional: Return embedded image content when supported (default: true)
}
```

#### `generate_multiple_images`

Generates multiple images based on an array of prompts using the configured image model (allowlist only).

```typescript
{
  prompts: string[];             // Required: Array of text descriptions for images to generate (1-10 prompts)
  model_id?: string;             // Optional: Override image model (allowlist only)
  seed?: number;                 // Optional: Random seed for reproducible generation
  go_fast?: boolean;             // Optional: Run faster predictions with optimized model (default: true)
  megapixels?: "1" | "0.25";     // Optional: Image resolution (default: "1")
  aspect_ratio?: string;         // Optional: Aspect ratio (e.g., "16:9", "4:3") (default: "1:1")
  output_format?: string;        // Optional: Output format ("webp", "jpg", "png") (default: "webp")
  output_quality?: number;       // Optional: Image quality (0-100) (default: 80)
  num_inference_steps?: number;  // Optional: Number of denoising steps (1-4) (default: 4)
  disable_safety_checker?: boolean; // Optional: Disable safety filter (default: false)
  support_image_mcp_response_type?: boolean; // Optional: Return embedded image content when supported (default: true)
}
```

#### `generate_image_variants`

Generates multiple variants of the same image from a single prompt using the configured image model (allowlist only).

```typescript
{
  prompt: string;                // Required: Text description for the image to generate variants of
  model_id?: string;             // Optional: Override image model (allowlist only)
  num_variants: number;          // Required: Number of image variants to generate (2-10, default: 4)
  prompt_variations?: string[];  // Optional: List of prompt modifiers to apply to variants (e.g., ["in watercolor style", "in oil painting style"])
  variation_mode?: "append" | "replace"; // Optional: How to apply variations - 'append' adds to base prompt, 'replace' uses variations directly (default: "append")
  seed?: number;                 // Optional: Base random seed. Each variant will use seed+variant_index
  go_fast?: boolean;             // Optional: Run faster predictions with optimized model (default: true)
  megapixels?: "1" | "0.25";     // Optional: Image resolution (default: "1")
  aspect_ratio?: string;         // Optional: Aspect ratio (e.g., "16:9", "4:3") (default: "1:1")
  output_format?: string;        // Optional: Output format ("webp", "jpg", "png") (default: "webp")
  output_quality?: number;       // Optional: Image quality (0-100) (default: 80)
  num_inference_steps?: number;  // Optional: Number of denoising steps (1-4) (default: 4)
  disable_safety_checker?: boolean; // Optional: Disable safety filter (default: false)
  support_image_mcp_response_type?: boolean; // Optional: Return embedded image content when supported (default: true)
}
```

#### `generate_svg`

Generates SVG/vector output based on a text prompt using the configured SVG model (allowlist only).

```typescript
{
  prompt: string;                // Required: Text description of the SVG to generate
  size?: string;                 // Optional: Size of the generated SVG (default: "1024x1024")
  style?: string;                // Optional: Style of the generated image (default: "any")
                                // Options: "any", "engraving", "line_art", "line_circuit", "linocut"
}
```

#### `prediction_list`

Retrieves a list of your recent predictions from Replicate.

```typescript
{
  limit?: number;  // Optional: Maximum number of predictions to return (1-100) (default: 50)
}
```

#### `get_prediction`

Gets detailed information about a specific prediction.

```typescript
{
  predictionId: string;  // Required: ID of the prediction to retrieve
}
```

#### `run_model`

Runs a model from the built-in, fixed list with a raw input payload (useful for video or restoration models). It ignores `REPLICATE_MODEL_ALLOWLIST`; use `run_replicate_model` for any other model.

```typescript
{
  model_id: string;                // Required: Replicate model id (allowlist only)
  input?: Record<string, unknown>; // Optional: Raw input payload for the model
}
```

#### `run_replicate_model`

Runs any model hosted on Replicate by its `owner/name[:version]` reference. Use this as an escape hatch when none of the curated tools fit. Call `get_model_schema` first if you don't know the input shape.

```typescript
{
  model: string;                              // Required: 'owner/name' or 'owner/name:version'
  input: Record<string, unknown>;             // Required: Model input parameters
  prefer_wait?: number;                       // Optional: Seconds to block waiting for sync output (1-60, default 60)
  return_as?: "url" | "base64" | "both";      // Optional: How to return file outputs (default "url")
}
```

Set the `REPLICATE_MODEL_ALLOWLIST` env var (comma-separated `owner/name` entries) to restrict which models can be invoked. Unset = any model allowed. Set-but-empty = deny all (the server fails closed rather than silently allowing everything).

#### `get_model_schema`

Fetches the OpenAPI input schema and description for a Replicate model so you can pass the right parameters to `run_replicate_model`.

```typescript
{
  model: string;  // Required: Replicate model reference in 'owner/name' form
}
```

#### `create_prediction`

Creates a prediction with the image model and polls for about 50 seconds. If it is still running, the result carries the prediction id — follow up with `get_prediction`. Cancelling the request cancels the prediction on Replicate. Takes the same parameters as `generate_image` (without `support_image_mcp_response_type`).

#### `cancel_prediction`

Cancels a running prediction and reports its resulting status.

```typescript
{
  predictionId: string;  // Required: ID of the prediction to cancel
}
```

#### `search_models`

Searches public Replicate models by task (for example "remove background") through Replicate's search API (beta). Returns `owner/name` references to use with `get_model_schema` / `run_replicate_model`.

```typescript
{
  query: string;   // Required: What to search for
  limit?: number;  // Optional: Number of results (1-50, default 20)
}
```

#### `edit_image`

Edits an existing image with a text instruction. The image is passed to whichever image input the chosen model's schema declares; options the model does not accept are skipped and reported in the result.

```typescript
{
  prompt: string;             // Required: Edit instruction
  image: string;              // Required: https:// URL or data:image/ URL of the source image
  model_id?: string;          // Optional: Editing model (allowlist only)
  aspect_ratio?: string;      // Optional
  output_format?: "webp" | "jpg" | "png";  // Optional
  seed?: number;              // Optional
  safety_tolerance?: number;  // Optional: 0-6
  support_image_mcp_response_type?: boolean;  // Optional: Return the image inline (default true)
}
```

### Available Resources

#### `imagelist`

Browse your history of generated images created with the configured image model.

#### `svglist`

Browse your history of generated SVG outputs created with the configured SVG model.

#### `predictionlist`

Browse all your Replicate predictions history.

### Available Prompts

Curated templates surfaced in Claude Desktop's slash menu and Cursor's `@`-palette. Each one fills in sensible defaults then delegates to the relevant generation tool.

| Prompt | Description | Arguments |
| --- | --- | --- |
| `logo` | Brand/product logo | `brand`, `style?`, `palette?` |
| `portrait` | Photoreal portrait | `subject`, `mood?`, `lens?` |
| `svg-icon` | Single-concept vector icon | `concept`, `style?` |
| `product-shot` | Studio product photography | `product`, `surface?` |
| `isometric-diagram` | Isometric technical illustration | `subject`, `emphasis?` |

### Structured Output

Every `generate_*` tool returns both human-readable `content` (text + image blocks) and machine-readable `structuredContent` that matches the tool's `outputSchema`.

| Tool | `structuredContent` shape |
| --- | --- |
| `generate_image` | `{ url, prompt, format, aspect_ratio, seed?, saved_path? }` |
| `generate_svg` | `{ url, prompt, size, style, svg?, saved_path? }` |
| `generate_multiple_images` | `{ images: [{ url, prompt, saved_path? }], format, aspect_ratio }` |
| `generate_image_variants` | `{ base_prompt, variation_mode, variants: [{ variant_index, url, prompt_used, seed?, saved_path? }], format, aspect_ratio }` |
| `edit_image` | `{ url, prompt, model, image_field, format?, aspect_ratio?, seed?, ignored_options? }` |
| `search_models` | `{ query, models: [{ model, description?, run_count?, tags?, url? }], collections }` |
| `cancel_prediction` | `{ id, status, model? }` |

Clients that understand MCP structured output can consume URLs and metadata directly without parsing prose.

### Environment Variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `REPLICATE_API_TOKEN` | yes | API token for [Replicate](https://replicate.com/account/api-tokens). The server exits immediately if it's missing. |
| `REPLICATE_IMAGE_MODEL_ID` | no | Overrides the default curated image model used by `generate_image`, `generate_multiple_images`, `generate_image_variants`, and `create_prediction`. The value must be in the built-in image allowlist. |
| `REPLICATE_SVG_MODEL_ID` | no | Overrides the default SVG model used by `generate_svg`. The value must be in the built-in SVG allowlist. |
| `REPLICATE_MODEL_ALLOWLIST` | no | Comma-separated `owner/name` entries that gate `run_replicate_model`. **Unset** = any model allowed. **Set-but-empty** = deny all (fail-closed). Evaluated once at process start, so set it in your MCP client's `env` block (not via a dotenv loaded later). |
| `REPLICATE_EDIT_MODEL_ID` | no | Default model for `edit_image` (default `black-forest-labs/flux-kontext-pro`). |
| `REPLICATE_OUTPUT_DIR` | no | Directory where every generated file is also saved. Replicate output URLs expire after one hour, so set this to keep results. Files are named `<timestamp>-<tool>-<id>.<ext>`, are never overwritten, and the tool result shows the saved path. A failed save does not fail the generation. **Unset** = off. With Docker the path is inside the container, so mount a volume: `docker run -e REPLICATE_OUTPUT_DIR=/data/outputs -v "$PWD/outputs:/data/outputs" ...`. |

## 💻 Development

1. Clone the repository:

```bash
git clone https://github.com/awkoy/replicate-flux-mcp.git
cd replicate-flux-mcp
```

2. Install dependencies:

```bash
npm install
```

3. Start the TypeScript watcher:

```bash
npm run watch
```

4. Build the project:

```bash
npm run build
```

5. Smoke-test the server with the MCP Inspector:

```bash
npm run inspector
```

6. Connect to Client:

```json
{
  "mcpServers": {
    "image-generation-mcp": {
      "command": "npx",
      "args": [
        "/Users/{USERNAME}/{PATH_TO}/replicate-flux-mcp/build/index.js"
      ],
      "env": {
        "REPLICATE_API_TOKEN": "YOUR REPLICATE API TOKEN"
      }
    }
  }
}
```

### Testing

```bash
npm run build && npm test
```

`npm test` runs the [Vitest](https://vitest.dev) suite in `tests/`. Nothing in it calls Replicate:

- `tests/server.test.ts`: an in-memory MCP client against the server with the Replicate client mocked. It checks that tool names, parameter names, types, enums, defaults and bounds still match the v0.4.1 baseline in `tests/fixtures/`, and covers tool calls and error handling.
- `tests/stdio.test.ts`: spawns `build/index.js` over stdio with a dummy token and talks to it as a 2025-era client and as a 2026-07-28 client.
- `tests/cli.test.ts` and `tests/errors.test.ts`: `--version` / `--help`, and the `Fix:` hints added to Replicate errors.

`npm run inspector` drives the built binary through the MCP Inspector, which is the way to try real generations with your own token.

### CI and Docker

GitHub Actions (`.github/workflows/ci.yml`) runs `npm ci --ignore-scripts`, a production `npm audit`, the build and the tests on Node 22 and 24, and builds the Docker image with a `--version` smoke test. Dependabot (`.github/dependabot.yml`) bumps npm packages (only releases older than 7 days), the SHA-pinned actions and the pinned `node:24-alpine` digest.

```bash
docker build -t replicate-flux-mcp .
docker run --rm -i -e REPLICATE_API_TOKEN=YOUR_TOKEN replicate-flux-mcp
# or: REPLICATE_API_TOKEN=YOUR_TOKEN docker compose run --rm replicate-flux-mcp
```

The image runs as the non-root `node` user and contains only production dependencies.

### Command-line flags

`replicate-flux-mcp --version` and `--help` print and exit without a token or network access; `--help` lists every environment variable. Any other argument is refused with exit code 2.

## ⚙️ Technical Details

### Stack

- **Model Context Protocol SDK v2** (`@modelcontextprotocol/server`) - Core MCP functionality; serves both 2025-era clients and the 2026-07-28 protocol revision over stdio. Requires Node.js 22+
- **Replicate API** - Provides access to state-of-the-art AI image generation models
- **TypeScript** - Ensures type safety and leverages modern JavaScript features
- **Zod** - Implements runtime type validation for robust API interactions

### Configuration

The server can be configured by modifying the `CONFIG` object in `src/config/index.ts` or by setting the `REPLICATE_IMAGE_MODEL_ID` / `REPLICATE_SVG_MODEL_ID` environment variables to override the defaults. The reported server version is read from `package.json`.

```typescript
export const CONFIG = {
  serverName: "replicate-flux-mcp",
  serverVersion: pkg.version, // from package.json
  imageModelId: process.env.REPLICATE_IMAGE_MODEL_ID ?? "black-forest-labs/flux-schnell",
  svgModelId: process.env.REPLICATE_SVG_MODEL_ID ?? "recraft-ai/recraft-v3-svg",
  pollingAttempts: 25,
  pollingInterval: 2000, // ms
  modelAllowlistConfigured: process.env.REPLICATE_MODEL_ALLOWLIST !== undefined,
  modelAllowlist: (process.env.REPLICATE_MODEL_ALLOWLIST ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
};
```

#### Switching models (no code changes)

Use env vars when launching the server (works with `npx`, Cursor, Claude Desktop, etc.). Curated image/SVG tool overrides must be in the built-in allowlists:

```bash
# Stay on defaults:
REPLICATE_API_TOKEN=YOUR_TOKEN npx -y replicate-flux-mcp

# Switch to other allowlisted models
REPLICATE_IMAGE_MODEL_ID="google/imagen-4" \
REPLICATE_SVG_MODEL_ID="recraft-ai/recraft-v3-svg" \
REPLICATE_API_TOKEN=YOUR_TOKEN \
npx -y replicate-flux-mcp
```

`modelAllowlist` is evaluated once at process start from `REPLICATE_MODEL_ALLOWLIST`. Restart the server after changing it.

## 🔍 Troubleshooting

### Common Issues

Tool errors end with a `Fix:` line (for example on HTTP 401, 402, 404, 422, 429 or 5xx from Replicate) that tells the model, and you, what to change before retrying.

#### Authentication Error
- Ensure your `REPLICATE_API_TOKEN` is correctly set in the environment
- Verify your token is valid by testing it with the Replicate API directly

#### Payment Required (HTTP 402)
- The Replicate account has no credit or payment method; add one at https://replicate.com/account/billing

#### Safety Filter Triggered
- The model has a built-in safety filter that may block certain prompts
- Try modifying your prompt to avoid potentially problematic content

#### Timeout Error
- For larger images or busy servers, you might need to increase `pollingAttempts` or `pollingInterval` in the configuration
- Default settings should work for most use cases

## 🤝 Contributing

Contributions are welcome! Please follow these steps to contribute:

1. Fork the repository
2. Create your feature branch (`git checkout -b feature/amazing-feature`)
3. Commit your changes (`git commit -m 'Add some amazing feature'`)
4. Push to the branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

For feature requests or bug reports, please create a GitHub issue. If you like this project, consider starring the repository!

## 📄 License

This project is licensed under the MIT License - see the LICENSE file for details.

## 🔗 Resources

- [Model Context Protocol Documentation](https://modelcontextprotocol.io)
- [Replicate API Documentation](https://replicate.com/docs)
- [Try for Free Collection](https://replicate.com/collections/try-for-free)
- [Flux Schnell Model](https://replicate.com/black-forest-labs/flux-schnell)
- [Recraft V3 SVG Model](https://replicate.com/recraft-ai/recraft-v3-svg)
- [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk)
- [Smithery Documentation](https://smithery.ai/docs)
- [Glama.ai MCP Servers](https://glama.ai/mcp/servers)
- [Author: Yaroslav Boiko](https://yaroslavboiko.com)

## 🎨 Examples

![Demo](https://github.com/user-attachments/assets/ad6db606-ae3a-48db-a1cc-e1f88847769e)

| Multiple Prompts | Prompt Variants |
|-----------------|-----------------|
| ![Multiple prompts example: "A serene mountain lake at sunset", "A bustling city street at night", "A peaceful garden in spring"](https://github.com/user-attachments/assets/e5ac56d2-bfbb-4f33-938c-a3d7bffeee60) | ![Variants example: Base prompt "A majestic castle" with modifiers "in watercolor style", "as an oil painting", "with gothic architecture"](https://github.com/user-attachments/assets/8ebe5992-4803-4bf3-a82a-251135b0698a) |

Here are some examples of how to use the tools:

### Batch Image Generation with `generate_multiple_images`

Create multiple distinct images at once with different prompts:

```json
{
  "prompts": [
    "A red sports car on a mountain road", 
    "A blue sports car on a beach", 
    "A vintage sports car in a city street"
  ]
}
```

### Image Variants with `generate_image_variants`

Create different interpretations of the same concept using seeds:

```json
{
  "prompt": "A futuristic city skyline at night",
  "num_variants": 4,
  "seed": 42
}
```

Or explore style variations with prompt modifiers:

```json
{
  "prompt": "A character portrait",
  "prompt_variations": [
    "in anime style", 
    "in watercolor style", 
    "in oil painting style", 
    "as a 3D render"
  ]
}
```

---

Made with ❤️ by Yaroslav Boiko
