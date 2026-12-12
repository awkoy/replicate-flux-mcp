import type {
  CallToolResult,
  ServerContext,
} from "@modelcontextprotocol/server";
import { createPrediction } from "../services/runPrediction.js";
import type { StartPredictionParams } from "../types/newTools.js";
import { handleError } from "../utils/error.js";
import {
  modelAllowlistError,
  versionAllowlistError,
} from "../utils/modelAllowlist.js";
import { resolveModelRef } from "../utils/modelRef.js";
import { prepareInput } from "../utils/localFiles.js";
import { followUpText } from "../utils/predictionText.js";

/**
 * Starts a prediction for any model and returns at once, for runs longer than
 * the client will wait on one tool call (video, music, cold starts).
 */
export const registerStartPredictionTool = async (
  { model, input }: StartPredictionParams,
  ctx: ServerContext
): Promise<CallToolResult> => {
  try {
    const refused = modelAllowlistError(model);
    if (refused) return refused;
    const wrongVersion = await versionAllowlistError(model, ctx.mcpReq.signal);
    if (wrongVersion) return wrongVersion;

    // Same reference and input handling as run_replicate_model: community
    // models get their latest version, file:// inputs are uploaded.
    const resolved = await resolveModelRef(model, ctx.mcpReq.signal);
    if ("error" in resolved) return resolved.error;

    const prediction = await createPrediction(
      resolved.ref,
      await prepareInput(input, ctx.mcpReq.signal),
      { signal: ctx.mcpReq.signal }
    );
    return {
      content: [{ type: "text", text: followUpText(prediction) }],
      structuredContent: {
        id: prediction.id,
        status: prediction.status,
        ...(prediction.model ? { model: prediction.model } : {}),
        ...(prediction.created_at ? { created_at: prediction.created_at } : {}),
      },
    };
  } catch (error) {
    return handleError(error);
  }
};
