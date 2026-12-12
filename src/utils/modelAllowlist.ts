import type { CallToolResult } from "@modelcontextprotocol/server";
import { CONFIG } from "../config/index.js";
import { replicate } from "../services/replicate.js";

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

/**
 * A version id is global on Replicate and a prediction is created from the id
 * alone, so 'allowed/model:<version of another model>' would run that other
 * model. With an allowlist set, an explicit version must therefore belong to
 * the named model. Throws on any lookup failure other than "not found", so a
 * version that cannot be verified never runs.
 */
export async function versionAllowlistError(
  model: string,
  signal?: AbortSignal
): Promise<CallToolResult | undefined> {
  const [ownerName, version] = model.split(":");
  if (!CONFIG.modelAllowlistConfigured || !version) return undefined;
  const [owner, name] = ownerName.split("/");
  try {
    await replicate.models.versions.get(owner, name, version, { signal });
    return undefined;
  } catch (error) {
    const status = (error as { response?: { status?: number } })?.response?.status;
    if (status !== 404) throw error;
    return {
      isError: true,
      content: [
        {
          type: "text",
          text:
            `Version '${version}' is not a version of '${ownerName}', so REPLICATE_MODEL_ALLOWLIST does not allow it.\n` +
            `Fix: call get_model_schema for ${ownerName} and use its latest version id, or omit the version.`,
        },
      ],
    };
  }
}
