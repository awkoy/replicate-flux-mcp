import { SvgGenerationParams } from "../types/index.js";
import { replicate } from "../services/replicate.js";
import { handleError } from "../utils/error.js";
import type {
  CallToolResult,
  ServerContext,
} from "@modelcontextprotocol/server";
import { urlToSvg } from "../utils/image.js";
import { FileOutput } from "replicate";
import { resolveSvgModelId } from "../utils/model.js";
import { saveOutput, savedContent, savedField } from "../utils/saveOutput.js";

export const registerGenerateSvgTool = async (
  input: SvgGenerationParams,
  ctx: ServerContext
): Promise<CallToolResult> => {
  try {
    const modelId = resolveSvgModelId();
    const output = (await replicate.run(modelId, {
      signal: ctx.mcpReq.signal,
      input,
    })) as FileOutput;

    const svgUrl = output.url() as unknown as string;
    if (!svgUrl) {
      throw new Error("Failed to generate SVG URL");
    }

    let svg: string | undefined;
    try {
      svg = await urlToSvg(svgUrl);
    } catch {
      svg = undefined;
    }

    const saved = await saveOutput(output, "generate_svg", { format: "svg", data: svg });
    const content: CallToolResult["content"] = [
      { type: "text", text: `Generated SVG URL: ${svgUrl}` },
      ...savedContent(saved),
    ];
    if (svg) content.push({ type: "text", text: svg });

    return {
      content,
      structuredContent: {
        url: svgUrl,
        prompt: input.prompt,
        size: input.size,
        style: input.style,
        ...(svg ? { svg } : {}),
        ...savedField(saved),
      },
    };
  } catch (error) {
    return handleError(error);
  }
};
