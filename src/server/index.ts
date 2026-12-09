import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { CONFIG } from "../config/index.js";
import { registerAllPrompts } from "../prompts/index.js";
import { registerAllResources } from "../resources/index.js";
import { registerAllTools } from "../tools/index.js";

/**
 * Builds a fully registered server instance. `serveStdio` calls this once per
 * connection and uses the same factory for both protocol eras (2025-xx
 * `initialize` clients and 2026-07-28 clients).
 */
export function createServer(): McpServer {
  const server = new McpServer(
    {
      name: CONFIG.serverName,
      title: "Replicate Flux MCP",
      version: CONFIG.serverVersion,
      websiteUrl: "https://github.com/awkoy/replicate-flux-mcp",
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
        "Replicate model (call get_model_schema first to learn its inputs).",
    }
  );

  registerAllTools(server);
  registerAllResources(server);
  registerAllPrompts(server);

  return server;
}

export function startServer() {
  const handle = serveStdio(createServer, {
    onerror: (error) => console.error("MCP transport error:", error.message),
  });
  console.error(
    `${CONFIG.serverName} v${CONFIG.serverVersion} running on stdio`
  );
  return handle;
}
