import { ImageVariantsGenerationParams } from "../types/index.js";
import { replicate } from "../services/replicate.js";
import { handleError } from "../utils/error.js";
import type { CallToolResult, ServerContext } from "@modelcontextprotocol/server";
import { mimeFor, outputToBase64 } from "../utils/image.js";
import { resolveImageModelId } from "../utils/model.js";
import { saveOutput, savedContent, savedField, type SavedFile } from "../utils/saveOutput.js";
import {
  firstFileOutput,
  formatFromUrl,
  getModelInputAdapter,
} from "../utils/modelInput.js";

type Variant = {
  variant_index: number;
  url: string;
  prompt_used: string;
  seed?: number;
  imageBase64?: string;
  saved?: SavedFile;
};

export const registerGenerateImageVariantsTool = async (
  input: ImageVariantsGenerationParams,
  ctx: ServerContext
): Promise<CallToolResult> => {
  const {
    prompt,
    num_variants,
    seed,
    prompt_variations,
    variation_mode,
    model_id,
    support_image_mcp_response_type,
    ...commonParams
  } = input;

  try {
    const modelId = resolveImageModelId(model_id);
    const fitInput = await getModelInputAdapter(modelId);
    const usingPromptVariations =
      !!prompt_variations && prompt_variations.length > 0;
    const effectiveVariants = usingPromptVariations
      ? Math.min(num_variants, prompt_variations!.length)
      : num_variants;
    const supportsImageContent = support_image_mcp_response_type !== false;

    const progressToken = ctx.mcpReq._meta?.progressToken;
    let done = 0;
    const notify = async (message: string) => {
      if (progressToken === undefined) return;
      await ctx.mcpReq.notify({
        method: "notifications/progress",
        params: {
          progressToken,
          progress: done,
          total: effectiveVariants,
          message,
        },
      });
    };

    await notify(`Starting ${effectiveVariants} variants`);

    const generationPromises = Array.from(
      { length: effectiveVariants },
      async (_, index) => {
        const variantSeed = seed !== undefined ? seed + index : undefined;

        let variantPrompt = prompt;
        if (usingPromptVariations) {
          const variation = prompt_variations![index];
          variantPrompt =
            variation_mode === "append" ? `${prompt} ${variation}` : variation;
        }

        const output = firstFileOutput(
          await replicate.run(modelId, {
            signal: ctx.mcpReq.signal,
            input: fitInput({
              prompt: variantPrompt,
              seed: variantSeed,
              ...commonParams,
            }),
          })
        );

        const imageUrl = String(output.url());
        const saved = await saveOutput(output, "generate_image_variants", {
          format: formatFromUrl(imageUrl) ?? input.output_format,
        });
        const imageBase64 = supportsImageContent
          ? await outputToBase64(output)
          : undefined;

        done += 1;
        await notify(`Completed ${done}/${effectiveVariants}`);

        const variant: Variant = {
          variant_index: index + 1,
          url: imageUrl,
          prompt_used: variantPrompt,
          imageBase64,
          saved,
        };
        if (variantSeed !== undefined) variant.seed = variantSeed;
        return variant;
      }
    );

    const variants = await Promise.all(generationPromises);
    const format = formatFromUrl(variants[0].url) ?? input.output_format;

    const content: CallToolResult["content"] = [
      {
        type: "text",
        text: usingPromptVariations
          ? `Generated ${variants.length} variants of "${prompt}" using custom prompt variations (${variation_mode} mode)`
          : `Generated ${variants.length} variants of: "${prompt}" using seed variations`,
      },
    ];

    for (const v of variants) {
      let description = `Variant #${v.variant_index}`;
      if (usingPromptVariations) description += `\nPrompt: "${v.prompt_used}"`;
      else if (v.seed !== undefined) description += ` (seed: ${v.seed})`;
      description += `\nImage URL: ${v.url}`;
      content.push({ type: "text", text: `\n\n${description}` }, ...savedContent(v.saved));
      if (supportsImageContent && v.imageBase64) {
        content.push({
          type: "image",
          data: v.imageBase64,
          mimeType: mimeFor(formatFromUrl(v.url) ?? format),
        });
      }
    }

    const structuredVariants = variants.map((v) => ({
      variant_index: v.variant_index,
      url: v.url,
      prompt_used: v.prompt_used,
      ...(v.seed !== undefined ? { seed: v.seed } : {}),
      ...savedField(v.saved),
    }));

    return {
      content,
      structuredContent: {
        base_prompt: prompt,
        variation_mode: usingPromptVariations ? variation_mode : "seed",
        variants: structuredVariants,
        format,
        aspect_ratio: input.aspect_ratio,
      },
    };
  } catch (error) {
    return handleError(error);
  }
};
