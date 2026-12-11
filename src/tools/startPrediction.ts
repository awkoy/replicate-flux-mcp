import type {
  CallToolResult,
  ServerContext,
} from "@modelcontextprotocol/server";
import { createPrediction } from "../services/runPrediction.js";
import type { StartPredictionParams } from "../types/newTools.js";
import { handleError } from "../utils/error.js";
import { modelAllowlistError } from "../utils/modelAllowlist.js";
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

    const prediction = await createPrediction(model, input, {
      signal: ctx.mcpReq.signal,
    });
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
