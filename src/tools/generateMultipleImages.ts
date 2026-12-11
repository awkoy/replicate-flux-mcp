import { MultiImageGenerationParams } from "../types/index.js";
import { replicate } from "../services/replicate.js";
import { handleError } from "../utils/error.js";
import type { CallToolResult, ServerContext } from "@modelcontextprotocol/server";
import { mimeFor, outputToBase64 } from "../utils/image.js";
import { resolveImageModelId } from "../utils/model.js";
import { saveOutput, savedContent, savedField } from "../utils/saveOutput.js";
import {
  firstFileOutput,
  formatFromUrl,
  getModelInputAdapter,
} from "../utils/modelInput.js";

export const registerGenerateMultipleImagesTool = async (
  input: MultiImageGenerationParams,
  ctx: ServerContext
): Promise<CallToolResult> => {
  const { prompts, model_id, support_image_mcp_response_type, ...commonParams } =
    input;
  const progressToken = ctx.mcpReq._meta?.progressToken;
  const total = prompts.length;
  let done = 0;
  const supportsImageContent = support_image_mcp_response_type !== false;

  try {
    const modelId = resolveImageModelId(model_id);
    const fitInput = await getModelInputAdapter(modelId);
    const notify = async (message: string) => {
      if (progressToken === undefined) return;
      await ctx.mcpReq.notify({
        method: "notifications/progress",
        params: { progressToken, progress: done, total, message },
      });
    };

    await notify(`Starting ${total} image generations`);

    const generationPromises = prompts.map(async (prompt) => {
      const output = firstFileOutput(
        await replicate.run(modelId, {
          signal: ctx.mcpReq.signal,
          input: fitInput({ prompt, ...commonParams }),
        })
      );

      const imageUrl = String(output.url());
      const saved = await saveOutput(output, "generate_multiple_images", {
        format: formatFromUrl(imageUrl) ?? input.output_format,
      });
      const imageBase64 = supportsImageContent
        ? await outputToBase64(output)
        : undefined;

      done += 1;
      await notify(`Completed ${done}/${total}`);

      return { prompt, imageUrl, imageBase64, saved };
    });

    const results = await Promise.all(generationPromises);
    const format = formatFromUrl(results[0].imageUrl) ?? input.output_format;

    const content: CallToolResult["content"] = [
      {
        type: "text",
        text: `Generated ${results.length} images based on your prompts:`,
      },
    ];

    for (const result of results) {
      content.push({
        type: "text",
        text: `\n\nPrompt: "${result.prompt}"\nImage URL: ${result.imageUrl}`,
      }, ...savedContent(result.saved));
      if (supportsImageContent && result.imageBase64) {
        content.push({
          type: "image",
          data: result.imageBase64,
          mimeType: mimeFor(formatFromUrl(result.imageUrl) ?? format),
        });
      }
    }

    return {
      content,
      structuredContent: {
        images: results.map((r) => ({ url: r.imageUrl, prompt: r.prompt, ...savedField(r.saved) })),
        format,
        aspect_ratio: input.aspect_ratio,
      },
    };
  } catch (error) {
    return handleError(error);
  }
};
