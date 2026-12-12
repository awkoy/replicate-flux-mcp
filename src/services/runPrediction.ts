import type { CallToolResult } from "@modelcontextprotocol/server";
import type { Prediction } from "replicate";
import { CONFIG } from "../config/index.js";
import { toFileOutputs } from "../utils/fileOutput.js";
import {
  followUpText,
  isSucceeded,
  pollFailedText,
  summarizePrediction,
} from "../utils/predictionText.js";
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

function abortError(): Error {
  return Object.assign(new Error("The operation was aborted"), {
    name: "AbortError",
  });
}

/**
 * Creates a prediction for a model reference. `wait` sets `Prefer: wait=<s>`;
 * omit to return at once.
 *
 * `signal` is deliberately not given to the request, as `replicate.run` does
 * not either: aborting the POST mid-flight (it can be held open for up to a
 * minute by Prefer: wait) loses the prediction id while the prediction may
 * already exist and run up a bill. The create finishes instead; if the client
 * cancelled meanwhile, the new prediction is cancelled and AbortError thrown.
 */
export async function createPrediction(
  ref: string,
  input: Record<string, unknown>,
  { signal, wait }: { signal?: AbortSignal; wait?: number } = {}
): Promise<Prediction> {
  // Cancelled before anything was sent: create nothing.
  if (signal?.aborted) throw abortError();
  const prediction = await replicate.predictions.create({
    ...predictionTarget(ref),
    input,
    ...(wait ? { wait } : {}),
  });
  if (signal?.aborted) {
    await replicate.predictions.cancel(prediction.id).catch(() => undefined);
    throw abortError();
  }
  return prediction;
}

export type RunOutcome = {
  /** Latest state of the prediction. */
  prediction: Prediction;
  /** False when the budget ran out first; the prediction is still running. */
  done: boolean;
  /** For "succeeded": the output with FileOutputs, as `replicate.run` returns it. */
  output?: unknown;
  waitedSeconds: number;
  /** Set when checking the status failed after the prediction was created. */
  pollError?: string;
};

export async function runPrediction(
  ref: string,
  input: Record<string, unknown>,
  {
    signal,
    preferWait,
    maxWaitMs = CONFIG.maxWaitMs,
    startedAt = Date.now(),
  }: {
    signal?: AbortSignal;
    preferWait: number;
    maxWaitMs?: number;
    /** When the caller's work began; time already spent comes off the budget. */
    startedAt?: number;
  }
): Promise<RunOutcome> {
  // Prefer: wait counts towards the budget (Replicate caps it at 60 s).
  const left =
    maxWaitMs > 0 ? Math.max(0, maxWaitMs - (Date.now() - startedAt)) : 0;
  const wait =
    maxWaitMs > 0
      ? Math.max(1, Math.min(preferWait, Math.round(left / 1000)))
      : preferWait;
  const created = await createPrediction(ref, input, { signal, wait });

  // Returns at once when the prediction already finished during Prefer: wait.
  let polled;
  try {
    polled = await pollForCompletion(created, {
      signal,
      timeoutMs: Math.max(0, maxWaitMs - (Date.now() - startedAt)),
    });
  } catch (error) {
    // A client cancel: pollForCompletion already cancelled the prediction.
    if (error instanceof Error && error.name === "AbortError") throw error;
    // Anything else (network, 429/5xx after the client's retries) must not
    // lose the id: the prediction exists, runs and is billed regardless.
    return {
      prediction: created,
      done: false,
      waitedSeconds: Math.round((Date.now() - startedAt) / 1000),
      pollError: error instanceof Error ? error.message : String(error),
    };
  }
  const { prediction, done } = polled;

  const waitedSeconds = Math.round((Date.now() - startedAt) / 1000);
  if (!done || !isSucceeded(prediction.status)) {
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
        {
          type: "text",
          text: run.pollError
            ? pollFailedText(run.prediction, run.pollError)
            : followUpText(run.prediction, run.waitedSeconds),
        },
      ],
    };
  }
  if (!isSucceeded(run.prediction.status)) {
    return {
      isError: true,
      content: [{ type: "text", text: summarizePrediction(run.prediction) }],
    };
  }
  return undefined;
}

/** The client's fetch, as `replicate.run` uses for FileOutput downloads. */
export function fileFetch(): (url: string) => Promise<Response> {
  const clientFetch = (replicate as { fetch?: unknown }).fetch;
  return typeof clientFetch === "function"
    ? (clientFetch as (url: string) => Promise<Response>)
    : globalThis.fetch;
}
