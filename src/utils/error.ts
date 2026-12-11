import {
  ProtocolError,
  ProtocolErrorCode,
  type CallToolResult,
} from "@modelcontextprotocol/server";

/**
 * Tool errors carry what went wrong and, where we know it, what to do next,
 * so the model can correct its call instead of retrying blindly. The first
 * line keeps the historical `Error: <message>` shape.
 */
export type ToolError = { message: string; fix?: string; status?: number };

const TOKEN_FIX =
  "Set REPLICATE_API_TOKEN in the MCP client's env block to a valid token from https://replicate.com/account/api-tokens, then restart the server.";

/** Fix hints by Replicate HTTP status. */
const STATUS_FIXES: Record<number, string> = {
  401: TOKEN_FIX,
  403: TOKEN_FIX,
  402: "The Replicate account has no credit or payment method. Add one at https://replicate.com/account/billing; retrying will not help until then.",
  404: "The model, version or prediction was not found. Check the owner/name[:version] spelling, or call get_model_schema to confirm the model exists.",
  409: "Replicate refused the request because of a conflicting state. Wait a moment and retry.",
  422: "Replicate rejected the input. Call get_model_schema for the model's input schema, fix the named field and retry.",
  429: "Replicate rate limit reached. Wait a few seconds before retrying; generate several images in one generate_multiple_images call instead of many parallel calls.",
};

const SERVER_SIDE_FIX =
  "Replicate had a server-side problem. Retry later. A prediction may have been created anyway (and billed): check prediction_list before running the same input again.";

function httpStatusOf(error: unknown): number | undefined {
  const response = (error as { response?: { status?: unknown } })?.response;
  return typeof response?.status === "number" ? response.status : undefined;
}

export function toToolError(error: unknown): ToolError {
  if (error instanceof Error && error.name === "AbortError") {
    return { message: "The request was cancelled before Replicate finished." };
  }

  if (
    error instanceof ProtocolError &&
    error.code === ProtocolErrorCode.InvalidParams
  ) {
    return {
      message: error.message,
      fix: "Use one of the model ids listed above, or omit model_id to use the server's default model.",
    };
  }

  // Errors raised by our own checks (e.g. LocalFileError) carry their own hint.
  const ownFix = (error as { fix?: unknown } | null)?.fix;
  if (error instanceof Error && typeof ownFix === "string") {
    return { message: error.message, fix: ownFix };
  }

  const message = error instanceof Error ? error.message : String(error);
  const status = httpStatusOf(error);
  if (status === undefined) return { message };

  const fix = STATUS_FIXES[status] ?? (status >= 500 ? SERVER_SIDE_FIX : undefined);
  return { message, status, ...(fix ? { fix } : {}) };
}

export function handleError(error: unknown): CallToolResult {
  const { message, fix } = toToolError(error);
  return {
    content: [
      { type: "text", text: `Error: ${message}${fix ? `\nFix: ${fix}` : ""}` },
    ],
    isError: true,
  };
}
