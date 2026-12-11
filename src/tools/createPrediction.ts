import { CreatePredictionParams } from "../types/index.js";
import { pollForCompletion } from "../services/replicate.js";
import { createPrediction } from "../services/runPrediction.js";
import { handleError } from "../utils/error.js";
import type {
  CallToolResult,
  ServerContext,
} from "@modelcontextprotocol/server";
import { resolveImageModelId } from "../utils/model.js";
import { CONFIG } from "../config/index.js";
import { getModelInputAdapter } from "../utils/modelInput.js";

export const registerCreatePredictionTool = async (
  input: CreatePredictionParams,
  ctx: ServerContext
): Promise<CallToolResult> => {
  try {
    const signal = ctx.mcpReq.signal;
    const { model_id, ...predictionInput } = input;
    const modelId = resolveImageModelId(model_id);
    const fitInput = await getModelInputAdapter(modelId);
    // Not aborted mid-request (that would lose the id); cancelled after.
    const prediction = await createPrediction(modelId, fitInput(predictionInput), {
      signal,
    });

    const { prediction: latest, done } = await pollForCompletion(prediction, {
      signal,
    });
    const json = { type: "text" as const, text: JSON.stringify(latest, null, 2) };

    if (!done) {
      const waited = Math.round(
        (CONFIG.pollingAttempts * CONFIG.pollingInterval) / 1000
      );
      return {
        content: [
          {
            type: "text",
            text: `Prediction ${latest.id} is still "${latest.status}" after ${waited}s of polling; it keeps running on Replicate. Call get_prediction with predictionId "${latest.id}" to check its status and fetch the output when it has finished.`,
          },
          json,
        ],
      };
    }

    if (latest.status !== "succeeded") {
      const reason = latest.error ? `: ${String(latest.error)}` : "";
      return {
        isError: true,
        content: [
          json,
          {
            type: "text",
            text: `Prediction ${latest.id} ended with status "${latest.status}"${reason}`,
          },
        ],
      };
    }

    return { content: [json] };
  } catch (error) {
    return handleError(error);
  }
};
