import { createRequire } from "node:module";
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, resolve } from "node:path";
import { inputDirProblem } from "../utils/inputDir.js";
import { resolveMaxWaitMs } from "./maxWait.js";

// The version comes from package.json, so the MCP handshake and --version
// always report the published version instead of a hand-kept constant.
// createRequire resolves relative to this module, which sits two levels deep
// in both src/ (src/config/index.ts) and build/ (build/config/index.js).
const require = createRequire(import.meta.url);
const pkg = require("../../package.json") as { version: string };

const imageModelId = (process.env.REPLICATE_IMAGE_MODEL_ID?.trim() ||
  "black-forest-labs/flux-schnell") as `${string}/${string}`;
const svgModelId = (process.env.REPLICATE_SVG_MODEL_ID?.trim() ||
  "recraft-ai/recraft-v3-svg") as `${string}/${string}`;

// Optional directory for saving generated files (Replicate output URLs expire
// after an hour). Unset or empty = off. A leading "~" means the home directory.
export function resolveOutputDir(raw: string | undefined): string | undefined {
  const value = raw?.trim();
  if (!value) return undefined;
  const expanded = value === "~" || value.startsWith("~/")
    ? homedir() + value.slice(1)
    : value;
  return resolve(expanded);
}

// Per-file size limit for local input files (REPLICATE_INPUT_MAX_MB, in MiB).
// Default 25; capped at 100, the replicate client's upload limit. A missing,
// non-numeric or non-positive value falls back to the default.
export function resolveInputMaxBytes(raw: string | undefined): number {
  const mib = Number(raw?.trim() || NaN);
  const value = Number.isFinite(mib) && mib > 0 ? Math.min(mib, 100) : 25;
  return Math.floor(value * 1024 * 1024);
}

// Sandbox for local input files (`file://` values). Unset or empty = off.
// It must be absolute (or ~/...): a relative path would depend on the
// server's working directory, which desktop clients often set to / or $HOME.
// Too-broad directories (/, home or an ancestor of it) are refused at
// startup by startServer through `inputDirError`.
export function resolveInputDir(
  raw: string | undefined
): { dir?: string; error?: string } {
  const value = raw?.trim();
  if (!value) return {};
  if (value !== "~" && !value.startsWith("~/") && !isAbsolute(value)) {
    return { error: `REPLICATE_INPUT_DIR must be an absolute path (or start with ~/), got "${value}".` };
  }
  const dir = resolveOutputDir(value)!;
  let real = dir;
  try {
    real = realpathSync(dir);
  } catch {
    // Missing directory: reported when a file is first requested.
  }
  const error = inputDirProblem(dir) ?? inputDirProblem(real);
  return error ? { error } : { dir };
}

const inputDir = resolveInputDir(process.env.REPLICATE_INPUT_DIR);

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
  outputDir: resolveOutputDir(process.env.REPLICATE_OUTPUT_DIR),
  // Sandbox for local input files (`file://` values); undefined = off.
  inputDir: inputDir.dir,
  inputDirError: inputDir.error,
  inputMaxBytes: resolveInputMaxBytes(process.env.REPLICATE_INPUT_MAX_MB),
  maxWaitMs: resolveMaxWaitMs(process.env.REPLICATE_MAX_WAIT_SECONDS),
};
