import { describe, expect, it } from "vitest";
import { ProtocolError, ProtocolErrorCode } from "@modelcontextprotocol/server";
import { handleError, toToolError } from "../src/utils/error.js";

// The shape the replicate client throws: ApiError with the HTTP response.
const apiError = (status: number) =>
  Object.assign(new Error(`Request to https://api.replicate.com failed with status ${status}`), {
    name: "ApiError",
    response: { status },
  });

describe("toToolError", () => {
  it.each([
    [401, "REPLICATE_API_TOKEN"],
    [402, "billing"],
    [404, "get_model_schema"],
    [422, "get_model_schema"],
    [429, "rate limit"],
    [503, "prediction_list"],
  ])("HTTP %i carries a fix that mentions %s", (status, hint) => {
    const result = toToolError(apiError(status));
    expect(result.status).toBe(status);
    expect(result.fix).toContain(hint);
  });

  it("an allowlist refusal tells the model how to recover", () => {
    const err = new ProtocolError(ProtocolErrorCode.InvalidParams, 'model_id "x/y" is not allowed');
    expect(toToolError(err).fix).toContain("omit model_id");
  });

  it("a plain error passes through without a fix", () => {
    expect(toToolError(new Error("boom"))).toEqual({ message: "boom" });
    expect(toToolError("text")).toEqual({ message: "text" });
  });
});

describe("handleError", () => {
  it("keeps the `Error:` first line and appends the fix", () => {
    const result = handleError(apiError(422));
    expect(result.isError).toBe(true);
    const text = (result.content[0] as { text: string }).text;
    expect(text.split("\n")[0]).toMatch(/^Error: Request to .* 422$/);
    expect(text.split("\n")[1]).toMatch(/^Fix: /);
  });
});
