import type { Prediction } from "replicate";

/**
 * Plain-text descriptions of a prediction for the model reading the tool
 * result: what state it is in, where its files are, what went wrong, how long
 * it took, and what to call next.
 */

const RECHECK =
  "Call get_prediction again in 10-30 seconds; checking is free, do not start the model again.";

/** "successful" is not a documented status, but is treated like "succeeded". */
export const isSucceeded = (status: string): boolean =>
  status === "succeeded" || status === "successful";

/** Text for a prediction that was created but whose status could not be checked. */
export function pollFailedText(prediction: Prediction, reason: string): string {
  return (
    `Prediction ${prediction.id} was created, but checking its status failed (${reason}). ` +
    `It keeps running on Replicate and is billed either way: do not run the model again, that would start a second prediction. ` +
    `Call get_prediction with predictionId "${prediction.id}" to check its status and get the output.`
  );
}

/** Text the run/start tools return for a prediction that is still going. */
export function followUpText(prediction: Prediction, waitedSeconds?: number): string {
  const waited =
    waitedSeconds === undefined ? "" : ` after ${waitedSeconds}s of waiting`;
  return (
    `Prediction ${prediction.id} is "${prediction.status}"${waited}; it keeps running on Replicate (it was not canceled). ` +
    `Call get_prediction with predictionId "${prediction.id}" to check its status and get the output when it has finished` +
    ` (cancel_prediction stops it).` +
    (prediction.status === "starting"
      ? " \"starting\" usually means the model is booting; a cold start can take a few minutes."
      : "") +
    (waitedSeconds === undefined
      ? ""
      : " (The wait limit is REPLICATE_MAX_WAIT_SECONDS; a server operator whose MCP client allows long tool calls can set it to 0 to always wait for the output.)")
  );
}

/** Every https: / data: string anywhere in the output, in order. */
export function outputUrls(output: unknown): string[] {
  const urls: string[] = [];
  const walk = (value: unknown) => {
    if (typeof value === "string") {
      if (value.startsWith("https:") || value.startsWith("data:")) urls.push(value);
    } else if (Array.isArray(value)) {
      value.forEach(walk);
    } else if (typeof value === "object" && value !== null) {
      Object.values(value).forEach(walk);
    }
  };
  walk(output);
  return urls;
}

/** Text output: a string, or a list of string chunks (language models stream tokens). */
function outputText(output: unknown): string | undefined {
  if (typeof output === "string") return output;
  if (
    Array.isArray(output) &&
    output.length > 0 &&
    output.every((v) => typeof v === "string")
  ) {
    return output.join("");
  }
  return undefined;
}

function seconds(value: number | undefined): string | undefined {
  return typeof value === "number" ? `${Math.round(value * 10) / 10}s` : undefined;
}

function timingLine(prediction: Prediction): string | undefined {
  const parts: string[] = [];
  if (prediction.created_at) parts.push(`created ${prediction.created_at}`);
  if (prediction.completed_at) parts.push(`completed ${prediction.completed_at}`);
  const predict = seconds(prediction.metrics?.predict_time);
  if (predict) parts.push(`predict time ${predict}`);
  const total = seconds(prediction.metrics?.total_time);
  if (total) parts.push(`total time ${total}`);
  if (!prediction.completed_at && prediction.created_at) {
    const elapsed = Date.now() - Date.parse(prediction.created_at);
    if (Number.isFinite(elapsed) && elapsed >= 0) {
      parts.push(`running for ${Math.round(elapsed / 1000)}s`);
    }
  }
  return parts.length > 0 ? `Time: ${parts.join(", ")}` : undefined;
}

function errorText(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  return JSON.stringify(error);
}

/** Multi-line summary of a prediction in any status. */
export function summarizePrediction(prediction: Prediction): string {
  const model = prediction.model ? ` (${prediction.model})` : "";
  const lines = [`Prediction ${prediction.id}${model}: ${prediction.status}`];

  switch (isSucceeded(prediction.status) ? "succeeded" : prediction.status) {
    case "starting":
      lines.push(
        `The model is booting or queued; a cold start can take a few minutes. ${RECHECK}`
      );
      break;
    case "processing":
      lines.push(`The model is running. ${RECHECK}`);
      break;
    case "succeeded": {
      if (prediction.data_removed) {
        lines.push(
          "The output is no longer available: Replicate removes the output of API predictions an hour after they finish. " +
            "Run the model again if you need it (files saved with REPLICATE_OUTPUT_DIR are kept locally)."
        );
        break;
      }
      const urls = outputUrls(prediction.output);
      for (const url of urls) {
        lines.push(
          url.startsWith("data:")
            ? `Output: inline data URI (${url.length} characters, in the JSON below)`
            : `Output URL: ${url}`
        );
      }
      const text = urls.length === 0 ? outputText(prediction.output) : undefined;
      if (text !== undefined) {
        lines.push(`Output:\n${text}`);
      } else if (urls.length === 0) {
        lines.push(
          prediction.output === null || prediction.output === undefined
            ? "The model returned no output."
            : "Output is in the JSON below."
        );
      }
      if (urls.some((u) => u.startsWith("https:"))) {
        lines.push("Output URLs expire an hour after the prediction finished.");
      }
      break;
    }
    case "failed":
      lines.push(
        `Error: ${prediction.error ? errorText(prediction.error) : "(Replicate gave no error message)"}`
      );
      break;
    case "canceled":
      lines.push("The prediction was canceled; it has no output.");
      break;
    case "aborted":
      lines.push(
        "The prediction was aborted before it ran (for example it hit a deadline while queued); it has no output."
      );
      break;
  }

  const timing = timingLine(prediction);
  if (timing) lines.push(timing);
  return lines.join("\n");
}
