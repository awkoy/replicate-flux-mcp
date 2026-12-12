import { replicate } from "../services/replicate.js";
import { handleError } from "../utils/error.js";
import { GetPredictionParams } from "../types/index.js";
import type {
  CallToolResult,
  ServerContext,
} from "@modelcontextprotocol/server";
import type { Prediction } from "replicate";
import { CONFIG } from "../config/index.js";
import { fileFetch } from "../services/runPrediction.js";
import { toFileOutputs } from "../utils/fileOutput.js";
import { isSucceeded, summarizePrediction } from "../utils/predictionText.js";
import { saveOutputs, savedContent, type SavedFile } from "../utils/saveOutput.js";

/**
 * Saves per prediction id, kept for the life of the process, so repeated
 * get_prediction calls for one prediction write its files only once (and
 * report the same paths again).
 */
const saves = new Map<string, Promise<SavedFile[]>>();

/** With REPLICATE_OUTPUT_DIR set, saves a finished prediction's files once. */
function saveFinished(prediction: Prediction): Promise<SavedFile[]> {
  if (
    !CONFIG.outputDir ||
    !isSucceeded(prediction.status) ||
    prediction.data_removed ||
    prediction.output == null
  ) {
    return Promise.resolve([]);
  }
  let saved = saves.get(prediction.id);
  if (!saved) {
    saved = saveOutputs(
      toFileOutputs(prediction.output, (url) => fileFetch()(url)),
      "get_prediction"
    );
    saves.set(prediction.id, saved);
    // A failed save is not kept, so the next call tries again.
    const attempt = saved;
    void attempt.then(
      (list) => {
        if (list.some((s) => s.error) && saves.get(prediction.id) === attempt) {
          saves.delete(prediction.id);
        }
      },
      () => saves.delete(prediction.id)
    );
  }
  return saved;
}

export const registerGetPredictionTool = async (
  { predictionId }: GetPredictionParams,
  ctx?: ServerContext
): Promise<CallToolResult> => {
  try {
    const prediction = await replicate.predictions.get(predictionId, {
      signal: ctx?.mcpReq.signal,
    });
    const saved = await saveFinished(prediction);

    return {
      content: [
        // The raw prediction stays the first item, as before.
        {
          type: "text",
          text: JSON.stringify(prediction, null, 2),
        },
        // Status, output URLs, error and timing in plain words.
        { type: "text", text: summarizePrediction(prediction) },
        ...savedContent(saved),
      ],
    };
  } catch (error) {
    return handleError(error);
  }
};
