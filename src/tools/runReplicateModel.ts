import {
  runPrediction,
  unfinishedRunResult,
} from "../services/runPrediction.js";
import { handleError } from "../utils/error.js";
import type {
  CallToolResult,
  ServerContext,
} from "@modelcontextprotocol/server";
import { RunReplicateModelParams } from "../types/index.js";
import { saveOutputs, savedContent } from "../utils/saveOutput.js";
import {
  modelAllowlistError,
  versionAllowlistError,
} from "../utils/modelAllowlist.js";
import { resolveModelRef } from "../utils/modelRef.js";
import { outputToContent } from "../utils/outputContent.js";
import { prepareInput } from "../utils/localFiles.js";

export const registerRunReplicateModelTool = async (
  args: RunReplicateModelParams,
  ctx: ServerContext
): Promise<CallToolResult> => {
  // The wait limit covers the whole call, lookup and uploads included.
  const startedAt = Date.now();
  try {
    const refused = modelAllowlistError(args.model);
    if (refused) return refused;
    const wrongVersion = await versionAllowlistError(args.model, ctx.mcpReq.signal);
    if (wrongVersion) return wrongVersion;

    const resolved = await resolveModelRef(args.model, ctx.mcpReq.signal);
    if ("error" in resolved) return resolved.error;

    // Waits at most REPLICATE_MAX_WAIT_SECONDS, then hands back the id.
    const input = await prepareInput(args.input, ctx.mcpReq.signal);
    const run = await runPrediction(resolved.ref, input, {
      signal: ctx.mcpReq.signal,
      preferWait: args.prefer_wait,
      startedAt,
    });
    const unfinished = unfinishedRunResult(run);
    if (unfinished) return unfinished;
    const output = run.output;

    const saved = await saveOutputs(output, "run_replicate_model");
    const content = await outputToContent(output, args.return_as, {
      concatenate: resolved.concatenate,
    });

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
