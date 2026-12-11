import type { CallToolResult } from "@modelcontextprotocol/server";
import type { Prediction } from "replicate";
import { CONFIG } from "../config/index.js";
import { toFileOutputs } from "../utils/fileOutput.js";
import { followUpText, summarizePrediction } from "../utils/predictionText.js";
import { pollForCompletion, replicate } from "./replicate.js";

/**
 * Runs an 'owner/name[:version]' model like `replicate.run`, but within a
 * total time budget. `replicate.run` keeps polling for as long as the
 * prediction runs (up to 30 minutes on Replicate), far past the point where an
 * MCP client gives up on the tool call; this hands the prediction back instead
 * once the budget is spent, leaving it running so get_prediction can fetch it.
 */

/** What predictions.create needs for a model reference. */
export function predictionTarget(ref: string): { model: string } | { version: string } {
  const [model, version] = ref.split(":");
  return version ? { version } : { model };
}

/** Creates a prediction for a model reference. `wait` sets `Prefer: wait=<s>`; omit to return at once. */
export function createPrediction(
  ref: string,
  input: Record<string, unknown>,
  { signal, wait }: { signal?: AbortSignal; wait?: number } = {}
): Promise<Prediction> {
  return replicate.predictions.create({
    ...predictionTarget(ref),
    input,
    signal,
    ...(wait ? { wait } : {}),
  });
}

export type RunOutcome = {
  /** Latest state of the prediction. */
  prediction: Prediction;
  /** False when the budget ran out first; the prediction is still running. */
  done: boolean;
  /** For "succeeded": the output with FileOutputs, as `replicate.run` returns it. */
  output?: unknown;
  waitedSeconds: number;
};

export async function runPrediction(
  ref: string,
  input: Record<string, unknown>,
  {
    signal,
    preferWait,
    maxWaitMs = CONFIG.maxWaitMs,
  }: { signal?: AbortSignal; preferWait: number; maxWaitMs?: number }
): Promise<RunOutcome> {
  const startedAt = Date.now();
  // Prefer: wait counts towards the budget (Replicate caps it at 60 s).
  const wait = Math.max(1, Math.min(preferWait, Math.floor(maxWaitMs / 1000)));
  const created = await createPrediction(ref, input, { signal, wait });

  // Returns at once when the prediction already finished during Prefer: wait.
  const { prediction, done } = await pollForCompletion(created, {
    signal,
    timeoutMs: Math.max(0, maxWaitMs - (Date.now() - startedAt)),
  });

  const waitedSeconds = Math.round((Date.now() - startedAt) / 1000);
  if (!done || prediction.status !== "succeeded") {
    return { prediction, done, waitedSeconds };
  }
  const output = toFileOutputs(prediction.output, (url) => fileFetch()(url));
  return { prediction, done, output, waitedSeconds };
}

/**
 * The tool result for a run that did not succeed in time: still running (the
 * id and a get_prediction hint, not an error) or ended as failed / canceled /
 * aborted (an error). Undefined when the run succeeded.
 */
export function unfinishedRunResult(run: RunOutcome): CallToolResult | undefined {
  if (!run.done) {
    return {
      content: [
        { type: "text", text: followUpText(run.prediction, run.waitedSeconds) },
      ],
    };
  }
  if (run.prediction.status !== "succeeded") {
    return {
      isError: true,
      content: [{ type: "text", text: summarizePrediction(run.prediction) }],
    };
  }
  return undefined;
}

/** The client's fetch, as `replicate.run` uses for FileOutput downloads. */
function fileFetch(): (url: string) => Promise<Response> {
  const clientFetch = (replicate as { fetch?: unknown }).fetch;
  return typeof clientFetch === "function"
    ? (clientFetch as (url: string) => Promise<Response>)
    : globalThis.fetch;
}
