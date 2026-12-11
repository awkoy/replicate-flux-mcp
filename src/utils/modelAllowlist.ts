import type { CallToolResult } from "@modelcontextprotocol/server";
import { CONFIG } from "../config/index.js";

/**
 * REPLICATE_MODEL_ALLOWLIST gate shared by the tools that run an arbitrary
 * 'owner/name[:version]' model. Returns the tool error to send back when the
 * model is not allowed, or undefined when it may run.
 */
export function modelAllowlistError(model: string): CallToolResult | undefined {
  const [ownerName] = model.split(":");
  if (
    !CONFIG.modelAllowlistConfigured ||
    CONFIG.modelAllowlist.includes(ownerName)
  ) {
    return undefined;
  }
  const allowed =
    CONFIG.modelAllowlist.length > 0
      ? CONFIG.modelAllowlist.join(", ")
      : "(none — REPLICATE_MODEL_ALLOWLIST is set but empty)";
  return {
    isError: true,
    content: [
      {
        type: "text",
        text: `Model '${ownerName}' is not in REPLICATE_MODEL_ALLOWLIST. Allowed: ${allowed}`,
      },
    ],
  };
}
