import { PredictionListParams } from "../types/index.js";
import { replicate } from "../services/replicate.js";
import { handleError } from "../utils/error.js";
import type { Page, Prediction } from "replicate";
import type {
  CallToolResult,
  ServerContext,
} from "@modelcontextprotocol/server";

export const registerPredictionListTool = async (
  { limit }: PredictionListParams,
  ctx: ServerContext
): Promise<CallToolResult> => {
  try {
    const signal = ctx.mcpReq.signal;
    const predictions: Prediction[] = [];
    // Page manually (instead of replicate.paginate) so we can see whether
    // Replicate has another page after the last one we read.
    let page: Page<Prediction> = await replicate.predictions.list({ signal });
    predictions.push(...page.results);
    while (predictions.length < limit && page.next) {
      const response = await replicate.request(page.next, {
        method: "GET",
        signal,
      });
      page = (await response.json()) as Page<Prediction>;
      predictions.push(...page.results);
    }

    const returned = predictions.slice(0, limit);
    const moreExist = predictions.length > limit || Boolean(page.next);
    const summary =
      returned.length === 0
        ? "Found no predictions."
        : `Showing the ${returned.length} most recent prediction${
            returned.length === 1 ? "" : "s"
          }${
            moreExist
              ? `; more exist on Replicate (raise limit, up to 100, to see more).`
              : "; there are no more."
          }`;

    return {
      content: [
        { type: "text", text: summary },
        { type: "text", text: JSON.stringify(returned, null, 2) },
      ],
    };
  } catch (error) {
    return handleError(error);
  }
};
