import { replicate } from "../services/replicate.js";
import { Prediction } from "replicate";

// MCP `notifications/message` logging is deprecated as of the 2026-07-28 spec
// (SEP-2577); stdio servers log to stderr instead.
export async function fetchAllPredictions(scope: string): Promise<Prediction[]> {
  try {
    const predictions: Prediction[] = [];
    for await (const page of replicate.paginate(replicate.predictions.list)) {
      predictions.push(...page);
    }
    return predictions;
  } catch (error) {
    console.error(
      `Error listing ${scope}:`,
      error instanceof Error ? error.message : String(error)
    );
    return [];
  }
}
