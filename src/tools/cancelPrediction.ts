import { replicate } from "../services/replicate.js";
import { handleError } from "../utils/error.js";
import type {
  CallToolResult,
  ServerContext,
} from "@modelcontextprotocol/server";
import type { CancelPredictionParams } from "../types/newTools.js";

export const registerCancelPredictionTool = async (
  { predictionId }: CancelPredictionParams,
  ctx: ServerContext
): Promise<CallToolResult> => {
  try {
    const prediction = await replicate.predictions.cancel(predictionId, {
      signal: ctx.mcpReq.signal,
    });
    const id = prediction?.id ?? predictionId;
    const status = prediction?.status ?? "unknown";

    const text =
      status === "canceled"
        ? `Prediction ${id} is canceled.`
        : `Prediction ${id} was not canceled: its status is '${status}'` +
          (status === "succeeded" || status === "failed"
            ? " (it had already finished)."
            : ". Check again with get_prediction.");

    return {
      content: [{ type: "text", text }],
      structuredContent: {
        id,
        status,
        ...(prediction?.model ? { model: prediction.model } : {}),
      },
    };
  } catch (error) {
    return handleError(error);
  }
};
