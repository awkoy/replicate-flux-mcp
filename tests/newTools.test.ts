import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";

// No network: every Replicate call goes to this stub.
const replicateStub = {
  run: vi.fn(),
  request: vi.fn(),
  predictions: { get: vi.fn(), create: vi.fn(), list: vi.fn(), cancel: vi.fn() },
  models: { get: vi.fn() },
  paginate: vi.fn(async function* () {}),
};
vi.mock("../src/services/replicate.js", () => ({
  replicate: replicateStub,
  pollForCompletion: vi.fn(async () => null),
}));

const { createServer } = await import("../src/server/index.js");
const { clearEditSchemaCache } = await import("../src/tools/editImage.js");

const fileOutput = (url: string) => ({
  url: () => new URL(url),
  blob: async () => new Blob([Buffer.from("fake-image-bytes")]),
});

const jsonResponse = (body: unknown) => ({ json: async () => body });

const apiError = (status: number) =>
  Object.assign(new Error(`Request failed with status ${status}`), {
    name: "ApiError",
    response: { status },
  });

const text = (result: { content: unknown }) =>
  (result.content as { type: string; text?: string }[])
    .filter((c) => c.type === "text")
    .map((c) => c.text)
    .join("\n");

/** A trimmed Cog-style OpenAPI schema; enums sit behind allOf/$ref like Cog emits them. */
const modelInfo = (properties: Record<string, unknown>, extraSchemas: Record<string, unknown> = {}) => ({
  latest_version: {
    id: "v1",
    openapi_schema: {
      components: {
        schemas: { Input: { type: "object", properties }, ...extraSchemas },
      },
    },
  },
});

const kontextLike = modelInfo(
  {
    prompt: { type: "string" },
    input_image: { type: "string", format: "uri" },
    aspect_ratio: { allOf: [{ $ref: "#/components/schemas/aspect_ratio" }], default: "match_input_image" },
    output_format: { allOf: [{ $ref: "#/components/schemas/output_format" }], default: "png" },
    seed: { type: "integer" },
    safety_tolerance: { type: "integer", minimum: 0, maximum: 2 },
  },
  {
    aspect_ratio: { enum: ["match_input_image", "1:1", "16:9"] },
    output_format: { enum: ["jpg", "png"] },
  }
);

const flux2Like = modelInfo({
  prompt: { type: "string" },
  input_images: { type: "array", items: { type: "string", format: "uri" } },
  aspect_ratio: { type: "string", enum: ["1:1", "16:9"] },
  output_format: { type: "string", enum: ["webp", "jpg", "png"] },
});

let client: Client;

beforeEach(async () => {
  clearEditSchemaCache();
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createServer().connect(serverSide);
  client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(clientSide);
});

afterEach(async () => {
  await client.close();
  vi.clearAllMocks();
  delete process.env.REPLICATE_EDIT_MODEL_ID;
});

describe("new tools are listed", () => {
  it("search_models, cancel_prediction and edit_image have honest annotations", async () => {
    const { tools } = await client.listTools();
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
    expect(byName.search_models.annotations).toMatchObject({ readOnlyHint: true, openWorldHint: true });
    expect(byName.cancel_prediction.annotations).toMatchObject({
      readOnlyHint: false,
      idempotentHint: true,
    });
    expect(byName.edit_image.annotations).toMatchObject({ readOnlyHint: false });
    expect(byName.edit_image.inputSchema.required?.slice().sort()).toEqual(["image", "prompt"]);
    for (const name of ["search_models", "cancel_prediction", "edit_image"]) {
      expect(byName[name].outputSchema, name).toBeDefined();
    }
  });
});

describe("search_models", () => {
  it("calls /search and returns a compact list", async () => {
    replicateStub.request.mockResolvedValueOnce(
      jsonResponse({
        query: "upscale",
        models: [
          {
            model: {
              owner: "nightmareai",
              name: "real-esrgan",
              description: "Real-ESRGAN with optional face correction",
              run_count: 123456,
              url: "https://replicate.com/nightmareai/real-esrgan",
              latest_version: { openapi_schema: { huge: true } },
            },
            metadata: { generated_description: "ignored", tags: ["upscale", "image"], score: 0.9 },
          },
          // Missing metadata and description: falls back gracefully.
          { model: { owner: "acme", name: "tiny" } },
          // Junk entries are skipped.
          { model: { name: "no-owner" } },
          null,
        ],
        collections: [{ name: "Super resolution", slug: "super-resolution", description: "Upscale", models: [] }],
        pages: [],
      })
    );

    const result = await client.callTool({ name: "search_models", arguments: { query: "upscale" } });

    expect(result.isError).toBeFalsy();
    const [route, options] = replicateStub.request.mock.calls[0];
    expect(route).toBe("/search");
    expect(options.params).toEqual({ query: "upscale", limit: "20" });
    expect(options.signal).toBeInstanceOf(AbortSignal);

    expect(result.structuredContent).toEqual({
      query: "upscale",
      models: [
        {
          model: "nightmareai/real-esrgan",
          description: "Real-ESRGAN with optional face correction",
          run_count: 123456,
          tags: ["upscale", "image"],
          url: "https://replicate.com/nightmareai/real-esrgan",
        },
        { model: "acme/tiny" },
      ],
      collections: [{ slug: "super-resolution", name: "Super resolution", description: "Upscale" }],
    });
    expect(text(result)).toContain("1. nightmareai/real-esrgan (123,456 runs; tags: upscale, image)");
    expect(text(result)).toContain("get_model_schema");
    expect(text(result)).not.toContain("huge");
  });

  it("uses generated_description when the model has none, and tolerates an empty body", async () => {
    replicateStub.request.mockResolvedValueOnce(
      jsonResponse({
        models: [{ model: { owner: "a", name: "b" }, metadata: { generated_description: "Does things" } }],
      })
    );
    const result = await client.callTool({ name: "search_models", arguments: { query: "x", limit: 5 } });
    expect(result.structuredContent).toEqual({
      query: "x",
      models: [{ model: "a/b", description: "Does things" }],
      collections: [],
    });
    expect(replicateStub.request.mock.calls[0][1].params.limit).toBe("5");

    replicateStub.request.mockResolvedValueOnce(jsonResponse({}));
    const empty = await client.callTool({ name: "search_models", arguments: { query: "nothing" } });
    expect(empty.isError).toBeFalsy();
    expect(text(empty)).toContain("No models found");
  });

  it("rejects a limit above 50 before calling Replicate", async () => {
    const result = await client
      .callTool({ name: "search_models", arguments: { query: "x", limit: 51 } })
      .catch(() => ({ isError: true, content: [] }));
    expect(result.isError).toBe(true);
    expect(replicateStub.request).not.toHaveBeenCalled();
  });

  it("an API error comes back as a tool error", async () => {
    replicateStub.request.mockRejectedValueOnce(apiError(401));
    const result = await client.callTool({ name: "search_models", arguments: { query: "x" } });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain("REPLICATE_API_TOKEN");
  });
});

describe("cancel_prediction", () => {
  it("cancels and reports the resulting status", async () => {
    replicateStub.predictions.cancel.mockResolvedValueOnce({
      id: "p1",
      status: "canceled",
      model: "black-forest-labs/flux-schnell",
    });
    const result = await client.callTool({ name: "cancel_prediction", arguments: { predictionId: "p1" } });
    expect(result.isError).toBeFalsy();
    expect(replicateStub.predictions.cancel.mock.calls[0][0]).toBe("p1");
    expect(replicateStub.predictions.cancel.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
    expect(result.structuredContent).toEqual({
      id: "p1",
      status: "canceled",
      model: "black-forest-labs/flux-schnell",
    });
  });

  it("says so when the prediction had already finished", async () => {
    replicateStub.predictions.cancel.mockResolvedValueOnce({ id: "p2", status: "succeeded" });
    const result = await client.callTool({ name: "cancel_prediction", arguments: { predictionId: "p2" } });
    expect(result.structuredContent).toMatchObject({ status: "succeeded" });
    expect(text(result)).toContain("already finished");
  });

  it("a 404 carries a fix hint", async () => {
    replicateStub.predictions.cancel.mockRejectedValueOnce(apiError(404));
    const result = await client.callTool({ name: "cancel_prediction", arguments: { predictionId: "nope" } });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain("\nFix: ");
  });
});

describe("edit_image", () => {
  const image = "https://replicate.delivery/source.png";

  it("maps the image onto the schema's field and sends only the options it declares", async () => {
    replicateStub.models.get.mockResolvedValueOnce(kontextLike);
    replicateStub.run.mockResolvedValueOnce(fileOutput("https://replicate.delivery/edited.png"));

    const result = await client.callTool({
      name: "edit_image",
      arguments: { prompt: "make it night", image, aspect_ratio: "match_input_image", seed: 3 },
    });

    expect(result.isError).toBeFalsy();
    expect(replicateStub.models.get.mock.calls[0].slice(0, 2)).toEqual([
      "black-forest-labs",
      "flux-kontext-pro",
    ]);
    const [modelId, options] = replicateStub.run.mock.calls[0];
    expect(modelId).toBe("black-forest-labs/flux-kontext-pro");
    expect(options.input).toEqual({
      prompt: "make it night",
      input_image: image,
      aspect_ratio: "match_input_image",
      seed: 3,
    });
    expect(options.signal).toBeInstanceOf(AbortSignal);
    expect(result.structuredContent).toEqual({
      url: "https://replicate.delivery/edited.png",
      prompt: "make it night",
      model: "black-forest-labs/flux-kontext-pro",
      image_field: "input_image",
      aspect_ratio: "match_input_image",
      seed: 3,
    });
    const content = result.content as { type: string; mimeType?: string }[];
    expect(content.some((c) => c.type === "image" && c.mimeType === "image/png")).toBe(true);
  });

  it("wraps the image in an array for array fields, drops unknown options and caches the schema", async () => {
    replicateStub.models.get.mockResolvedValueOnce(flux2Like);
    replicateStub.run.mockResolvedValue([fileOutput("https://replicate.delivery/out.webp")]);
    const args = {
      prompt: "add a hat",
      image: "data:image/png;base64,iVBORw0KGgo=",
      model_id: "black-forest-labs/flux-2-pro",
      output_format: "webp",
      safety_tolerance: 2,
      support_image_mcp_response_type: false,
    };

    const result = await client.callTool({ name: "edit_image", arguments: args });
    await client.callTool({ name: "edit_image", arguments: args });

    expect(result.isError).toBeFalsy();
    expect(replicateStub.run.mock.calls[0][1].input).toEqual({
      prompt: "add a hat",
      input_images: ["data:image/png;base64,iVBORw0KGgo="],
      output_format: "webp",
    });
    expect(result.structuredContent).toMatchObject({
      image_field: "input_images",
      ignored_options: ["safety_tolerance"],
    });
    expect((result.content as { type: string }[]).every((c) => c.type === "text")).toBe(true);
    expect(text(result)).toContain("Not sent (the model has no such input): safety_tolerance");
    expect(replicateStub.models.get).toHaveBeenCalledTimes(1);
    replicateStub.run.mockReset();
  });

  it("falls back to any image URI field when no known name matches", async () => {
    replicateStub.models.get.mockResolvedValueOnce(
      modelInfo({
        prompt: { type: "string" },
        mask_image: { type: "string", format: "uri" },
        source_image: { type: "string", format: "uri" },
      })
    );
    replicateStub.run.mockResolvedValueOnce("https://replicate.delivery/o.jpg");
    process.env.REPLICATE_EDIT_MODEL_ID = "someone/custom-editor";

    const result = await client.callTool({
      name: "edit_image",
      arguments: { prompt: "x", image, support_image_mcp_response_type: false },
    });

    expect(result.isError).toBeFalsy();
    expect(replicateStub.run.mock.calls[0][0]).toBe("someone/custom-editor");
    expect(replicateStub.run.mock.calls[0][1].input).toEqual({ prompt: "x", source_image: image });
  });

  it("refuses a value outside the model's enum, listing the allowed ones", async () => {
    replicateStub.models.get.mockResolvedValueOnce(kontextLike);
    const result = await client.callTool({
      name: "edit_image",
      arguments: { prompt: "x", image, output_format: "webp" },
    });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain("Fix: Use one of: jpg, png");
    expect(replicateStub.run).not.toHaveBeenCalled();
  });

  it("refuses a number outside the model's range", async () => {
    replicateStub.models.get.mockResolvedValueOnce(kontextLike);
    const result = await client.callTool({
      name: "edit_image",
      arguments: { prompt: "x", image, safety_tolerance: 5 },
    });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain("between 0 and 2");
    expect(replicateStub.run).not.toHaveBeenCalled();
  });

  it("errors with a fix when the model has no image input", async () => {
    replicateStub.models.get.mockResolvedValueOnce(modelInfo({ prompt: { type: "string" } }));
    const result = await client.callTool({ name: "edit_image", arguments: { prompt: "x", image } });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain("no image input field");
    expect(text(result)).toContain("Fix: ");
  });

  it("errors with a fix when the model publishes no schema", async () => {
    replicateStub.models.get.mockResolvedValueOnce({ latest_version: null });
    const result = await client.callTool({ name: "edit_image", arguments: { prompt: "x", image } });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain("publishes no input schema");
  });

  it("refuses a model outside the editing allowlist without calling Replicate", async () => {
    const result = await client.callTool({
      name: "edit_image",
      arguments: { prompt: "x", image, model_id: "evil/model" },
    });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain("not allowed for image editing");
    expect(replicateStub.models.get).not.toHaveBeenCalled();
    expect(replicateStub.run).not.toHaveBeenCalled();
  });

  it("rejects an image that is neither https nor a data URL", async () => {
    const result = await client
      .callTool({ name: "edit_image", arguments: { prompt: "x", image: "http://example.com/a.png" } })
      .catch(() => ({ isError: true, content: [] }));
    expect(result.isError).toBe(true);
    expect(replicateStub.models.get).not.toHaveBeenCalled();
  });
});
