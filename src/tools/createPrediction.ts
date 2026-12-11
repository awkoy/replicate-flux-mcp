import { CreatePredictionParams } from "../types/index.js";
import { pollForCompletion, replicate } from "../services/replicate.js";
import { handleError } from "../utils/error.js";
import { CallToolResult } from "@modelcontextprotocol/server";
import { resolveImageModelId } from "../utils/model.js";
import { getModelInputAdapter } from "../utils/modelInput.js";

export const registerCreatePredictionTool = async (
  input: CreatePredictionParams
): Promise<CallToolResult> => {
  try {
    const { model_id, ...predictionInput } = input;
    const modelId = resolveImageModelId(model_id);
    const fitInput = await getModelInputAdapter(modelId);
    const prediction = await replicate.predictions.create({
      model: modelId,
      input: fitInput(predictionInput),
    });

    const completed = await pollForCompletion(prediction.id);

    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(completed || "Processing timed out", null, 2),
        },
      ],
    };
  } catch (error) {
    return handleError(error);
  }
};
