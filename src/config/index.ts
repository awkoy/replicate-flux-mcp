import { createRequire } from "node:module";

// The version comes from package.json, so the MCP handshake and --version
// always report the published version instead of a hand-kept constant.
// createRequire resolves relative to this module, which sits two levels deep
// in both src/ (src/config/index.ts) and build/ (build/config/index.js).
const require = createRequire(import.meta.url);
const pkg = require("../../package.json") as { version: string };

const imageModelId = (process.env.REPLICATE_IMAGE_MODEL_ID ??
  "black-forest-labs/flux-schnell") as `${string}/${string}`;
const svgModelId = (process.env.REPLICATE_SVG_MODEL_ID ??
  "recraft-ai/recraft-v3-svg") as `${string}/${string}`;

export const CONFIG = {
  serverName: "replicate-flux-mcp",
  serverTitle: "Replicate Flux MCP",
  serverVersion: pkg.version,
  serverUrl: "https://github.com/awkoy/replicate-flux-mcp",
  imageModelId,
  svgModelId,
  pollingAttempts: 25,
  pollingInterval: 2000, // ms
  modelAllowlistConfigured: process.env.REPLICATE_MODEL_ALLOWLIST !== undefined,
  modelAllowlist: (process.env.REPLICATE_MODEL_ALLOWLIST ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
};
