import { replicate } from "../services/replicate.js";
import { handleError } from "../utils/error.js";
import type {
  CallToolResult,
  ServerContext,
} from "@modelcontextprotocol/server";
import { CONFIG } from "../config/index.js";
import { RunReplicateModelParams } from "../types/index.js";
import { saveOutputs, savedContent } from "../utils/saveOutput.js";
import { resolveModelRef } from "../utils/modelRef.js";
import { outputToContent } from "../utils/outputContent.js";
import { prepareInput } from "../utils/localFiles.js";

export const registerRunReplicateModelTool = async (
  args: RunReplicateModelParams,
  ctx: ServerContext
): Promise<CallToolResult> => {
  try {
    const [ownerName] = args.model.split(":");
    if (
      CONFIG.modelAllowlistConfigured &&
      !CONFIG.modelAllowlist.includes(ownerName)
    ) {
      const allowed =
        CONFIG.modelAllowlist.length > 0
          ? CONFIG.modelAllowlist.join(", ")
          : "(none — REPLICATE_MODEL_ALLOWLIST is set but empty)";
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: `Model '${ownerName}' is not in REPLICATE_MODEL_ALLOWLIST. Allowed: ${allowed}`,
          },
        ],
      };
    }

    const resolved = await resolveModelRef(args.model, ctx.mcpReq.signal);
    if ("error" in resolved) return resolved.error;

    const output = await replicate.run(resolved.ref, {
      signal: ctx.mcpReq.signal,
      input: await prepareInput(args.input, ctx.mcpReq.signal),
      wait: { mode: "block", timeout: args.prefer_wait },
    });

    const saved = await saveOutputs(output, "run_replicate_model");
    const content = await outputToContent(output, args.return_as);

    content.push(...savedContent(saved));

    if (content.length === 0) {
      content.push({
        type: "text",
        text: "Model returned no output.",
      });
    }

    if (resolved.autoVersion) {
      content.push({
        type: "text",
        text: `Version: ${resolved.autoVersion} (latest version of ${args.model}, filled in automatically because none was given)`,
      });
    }

    return { content };
  } catch (error) {
    return handleError(error);
  }
};
