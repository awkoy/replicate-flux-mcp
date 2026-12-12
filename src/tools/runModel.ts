import { RunModelParams } from "../types/index.js";
import { replicate } from "../services/replicate.js";
import { handleError } from "../utils/error.js";
import type {
  CallToolResult,
  ServerContext,
  TextContent,
} from "@modelcontextprotocol/server";
import { assertAllowedModelId } from "../utils/model.js";
import { saveOutputs, savedContent } from "../utils/saveOutput.js";
import { outputToText } from "../utils/outputContent.js";
import { prepareInput } from "../utils/localFiles.js";

export const registerRunModelTool = async (
  input: RunModelParams,
  ctx: ServerContext
): Promise<CallToolResult> => {
  try {
    assertAllowedModelId(input.model_id);
    const modelId = input.model_id;
    const output = await replicate.run(modelId, {
      signal: ctx.mcpReq.signal,
      input: await prepareInput(input.input ?? {}, ctx.mcpReq.signal),
    });
    // Saving first lets the text use the Content-Type of files it read.
    const saved = await saveOutputs(output, "run_model");
    const { urls, text } = await outputToText(output);

    const content: TextContent[] = [
      {
        type: "text",
        text: `Model: ${modelId}`,
      },
    ];

    if (urls.length > 0) {
      content.push({
        type: "text",
        text: `Output URLs:\n${urls.join("\n")}`,
      }, ...savedContent(saved));
    }

    if (text) {
      content.push({
        type: "text",
        text: `Output:\n${text}`,
      });
    }

    if (urls.length === 0 && !text) {
      content.push({
        type: "text",
        text: "No output returned from the model.",
      });
    }

    return { content };
  } catch (error) {
    return handleError(error);
  }
};
