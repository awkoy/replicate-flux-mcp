import Replicate, { type Prediction } from "replicate";
import { CONFIG } from "../config/index.js";
import { noResendOfCreates } from "./createFetch.js";

export function getReplicateApiToken(): string {
  const token = process.env.REPLICATE_API_TOKEN;
  if (!token) {
    console.error(
      "Error: REPLICATE_API_TOKEN environment variable is required"
    );
    process.exit(1);
  }
  return token;
}

export const replicate = new Replicate({
  auth: getReplicateApiToken(),
  fetch: noResendOfCreates(),
});

export const TERMINAL_STATUSES: ReadonlySet<Prediction["status"]> = new Set([
  "succeeded",
  "failed",
  "canceled",
  "aborted",
  // Not in the documented status list, but never poll forever on it.
  "successful" as Prediction["status"],
]);

export type PollResult = {
  /** Latest state Replicate reported for the prediction. */
  prediction: Prediction;
  /** False when polling gave up before the prediction reached a terminal status. */
  done: boolean;
};

function abortError(): Error {
  return Object.assign(new Error("The operation was aborted"), {
    name: "AbortError",
  });
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError());
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Polls a prediction until it reaches a terminal status or the polling budget
 * (CONFIG.pollingAttempts x CONFIG.pollingInterval, or `timeoutMs` when given)
 * runs out. Running out of budget never cancels the prediction. When `signal`
 * aborts (the MCP client cancelled the request), polling stops, the prediction
 * is cancelled on Replicate (best effort, so it stops consuming credit) and an
 * AbortError is thrown.
 */
export async function pollForCompletion(
  prediction: Prediction,
  { signal, timeoutMs }: { signal?: AbortSignal; timeoutMs?: number } = {}
): Promise<PollResult> {
  let latest = prediction;
  const deadline = timeoutMs === undefined ? undefined : Date.now() + timeoutMs;
  try {
    for (let i = 0; deadline !== undefined || i < CONFIG.pollingAttempts; i++) {
      if (TERMINAL_STATUSES.has(latest.status)) {
        return { prediction: latest, done: true };
      }
      let delay = CONFIG.pollingInterval;
      if (deadline !== undefined) {
        const left = deadline - Date.now();
        if (left <= 0) break;
        delay = Math.min(delay, left);
      }
      await sleep(delay, signal);
      latest = await replicate.predictions.get(latest.id, { signal });
    }
  } catch (error) {
    if (signal?.aborted) {
      await replicate.predictions.cancel(latest.id).catch(() => undefined);
      throw abortError();
    }
    throw error;
  }
  return { prediction: latest, done: TERMINAL_STATUSES.has(latest.status) };
}
