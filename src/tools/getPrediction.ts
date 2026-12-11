import { replicate } from "../services/replicate.js";
import { handleError } from "../utils/error.js";
import { GetPredictionParams } from "../types/index.js";
import type {
  CallToolResult,
  ServerContext,
} from "@modelcontextprotocol/server";
import { summarizePrediction } from "../utils/predictionText.js";

export const registerGetPredictionTool = async (
  { predictionId }: GetPredictionParams,
  ctx?: ServerContext
): Promise<CallToolResult> => {
  try {
    const prediction = await replicate.predictions.get(predictionId, {
      signal: ctx?.mcpReq.signal,
    });

    return {
      content: [
        // Status, output URLs, error and timing first; the raw JSON after it.
        { type: "text", text: summarizePrediction(prediction) },
        {
          type: "text",
          text: JSON.stringify(prediction, null, 2),
        },
      ],
    };
  } catch (error) {
    return handleError(error);
  }
};
