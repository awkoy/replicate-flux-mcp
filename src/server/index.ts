import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { CONFIG } from "../config/index.js";
import { registerAllPrompts } from "../prompts/index.js";
import { registerAllResources } from "../resources/index.js";
import { registerAllTools } from "../tools/index.js";

export const LIST_CACHE = { ttlMs: 5 * 60_000, cacheScope: "private" } as const;

/**
 * Builds a fully registered server instance. `serveStdio` calls this once per
 * connection and uses the same factory for both protocol eras (2025-xx
 * `initialize` clients and 2026-07-28 clients).
 */
export function createServer(): McpServer {
  const server = new McpServer(
    {
      name: CONFIG.serverName,
      title: CONFIG.serverTitle,
      version: CONFIG.serverVersion,
      websiteUrl: CONFIG.serverUrl,
    },
    {
      capabilities: {
        resources: {},
        tools: {},
        prompts: {},
      },
      instructions:
        "MCP server for Replicate models. Use generate_image / generate_svg " +
        "for text-to-image and text-to-SVG, run_replicate_model for any other " +
        "Replicate model (call get_model_schema first to learn its inputs). " +
        "Use search_models to find a model, edit_image to change an existing " +
        "image, cancel_prediction to stop a running prediction. " +
        "For long runs (video, music, cold starts) use start_prediction, then " +
        "get_prediction with its id; run_replicate_model also hands back the " +
        "id instead of the output if the model is not done in time. " +
        "Errors end with a `Fix:` line that says how to correct the call. " +
        "Every generation is billed to the user's Replicate account: do not " +
        "repeat a call just to retry, check prediction_list first. " +
        "Replicate output URLs expire after an hour; a `Saved to:` line " +
        "means the file was also saved locally (REPLICATE_OUTPUT_DIR). " +
        "An input value that is exactly file://<path> sends a local file, only if REPLICATE_INPUT_DIR is set.",
      // Cache hints for 2026-07-28 clients (SEP-2549). The tool, prompt and
      // template lists only change with the process's environment, so a
      // client may keep them for five minutes; `private` because they depend
      // on this operator's REPLICATE_* settings. resources/list (prediction
      // history) and resource reads are live data and keep the SDK default.
      cacheHints: {
        "server/discover": LIST_CACHE,
        "tools/list": LIST_CACHE,
        "prompts/list": LIST_CACHE,
        "resources/templates/list": LIST_CACHE,
      },
    }
  );

  registerAllTools(server);
  registerAllResources(server);
  registerAllPrompts(server);

  return server;
}

export function startServer() {
  if (CONFIG.inputDirError) throw new Error(CONFIG.inputDirError);
  const handle = serveStdio(() => {
    try {
      return createServer();
    } catch (error) {
      // serveStdio reports a failed factory only through onerror, after which
      // the process would sit on stdin serving nothing. Fail loudly instead.
      console.error(
        "Failed to start stdio server:",
        error instanceof Error ? error.message : String(error)
      );
      process.exit(1);
    }
  }, {
    onerror: (error) => console.error("MCP transport error:", error.message),
  });
  console.error(
    `${CONFIG.serverName} v${CONFIG.serverVersion} running on stdio`
  );
  return handle;
}
