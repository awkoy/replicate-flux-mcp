import { CONFIG } from "./config/index.js";

/**
 * What the command line asked for. `run` starts the stdio server; the other
 * kinds print something and stop before REPLICATE_API_TOKEN is read or any
 * network call is made, so `--version` works in CI, Docker smoke tests and
 * health scripts without a token.
 */
export type CliAction =
  | { kind: "run" }
  | { kind: "version" }
  | { kind: "help" }
  | { kind: "unknown"; option: string };

export type CliReply = {
  text: string;
  stream: "stdout" | "stderr";
  exitCode: number;
};

/**
 * The server is configured through environment variables only. The first
 * argument decides; anything unrecognised is an error rather than ignored,
 * because a server that silently starts on stdin after `--verison` is worse
 * than one that says no.
 */
export function parseCliArgs(argv: readonly string[]): CliAction {
  const first = argv[0];
  if (first === undefined) return { kind: "run" };
  if (first === "--version" || first === "-v") return { kind: "version" };
  if (first === "--help" || first === "-h") return { kind: "help" };
  return { kind: "unknown", option: first };
}

export function versionText(): string {
  return `${CONFIG.serverVersion}\n`;
}

/** Kept in step with the README's environment table by tests/cli.test.ts. */
export function usageText(): string {
  return `Usage: replicate-flux-mcp [--version | --help]

MCP server for Replicate image, SVG and arbitrary-model generation.
Runs over stdio. Everything is configured through environment variables.

Environment:
  REPLICATE_API_TOKEN        required: API token from https://replicate.com/account/api-tokens
  REPLICATE_IMAGE_MODEL_ID   default image model (built-in image allowlist only;
                             default black-forest-labs/flux-schnell)
  REPLICATE_SVG_MODEL_ID     default SVG model (default recraft-ai/recraft-v3-svg)
  REPLICATE_MODEL_ALLOWLIST  comma-separated owner/name list gating run_replicate_model
                             and start_prediction;
                             unset = any model, set but empty = none
  REPLICATE_EDIT_MODEL_ID    default model for edit_image
                             (default black-forest-labs/flux-kontext-pro)
  REPLICATE_OUTPUT_DIR       also save generated files to this directory;
                             unset = off (Replicate URLs expire after an hour)
  REPLICATE_INPUT_DIR        let model inputs send local files from this directory
                             as file://<path>; unset = off (files go to Replicate)
  REPLICATE_INPUT_MAX_MB     per-file size limit for local input files
                             (default 25, at most 100)
  REPLICATE_MAX_WAIT_SECONDS how long run_replicate_model waits before returning the
                             prediction id for get_prediction (default 50; 0 = no limit)

Docs:
  README     ${CONFIG.serverUrl}#readme
  Changelog  ${CONFIG.serverUrl}/blob/main/CHANGELOG.md
`;
}

/** What to print, where, and the exit status: pure, so it can be unit-tested. */
export function cliReply(
  action: Exclude<CliAction, { kind: "run" }>
): CliReply {
  switch (action.kind) {
    case "version":
      return { text: versionText(), stream: "stdout", exitCode: 0 };
    case "help":
      return { text: usageText(), stream: "stdout", exitCode: 0 };
    case "unknown":
      return {
        text: `Unknown option: ${action.option}\n\n${usageText()}`,
        stream: "stderr",
        exitCode: 2,
      };
  }
}
