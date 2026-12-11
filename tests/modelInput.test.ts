import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";

// No network: every Replicate call goes to this stub.
const replicateStub = {
  run: vi.fn(),
  predictions: { get: vi.fn(), create: vi.fn(), list: vi.fn() },
  models: { get: vi.fn() },
  paginate: vi.fn(async function* () {}),
};
vi.mock("../src/services/replicate.js", () => ({
  replicate: replicateStub,
  pollForCompletion: vi.fn(async () => null),
}));

const { createServer } = await import("../src/server/index.js");
const { clearModelInputSchemaCache, fitInputToSchema, parseInputSchema } =
  await import("../src/utils/modelInput.js");
const { IMAGE_GENERATION_MODEL_IDS } = await import("../src/utils/model.js");

const fileOutput = (url: string) => ({
  url: () => new URL(url),
  blob: async () => new Blob([Buffer.from("fake-image-bytes")]),
});

// An illustrative Cog-style OpenAPI document (the shape Replicate publishes in
// latest_version.openapi_schema). It is NOT the real schema of any model.
const cogSchema = {
  openapi: "3.0.2",
  components: {
    schemas: {
      Input: {
        type: "object",
        required: ["prompt"],
        properties: {
          prompt: { type: "string", title: "Prompt" },
          seed: { type: "integer", title: "Seed" },
          aspect_ratio: {
            allOf: [{ $ref: "#/components/schemas/aspect_ratio" }],
            default: "1:1",
          },
          output_format: {
            allOf: [{ $ref: "#/components/schemas/output_format" }],
            default: "jpg",
          },
          output_quality: { type: "integer", minimum: 0, maximum: 100 },
          safety_tolerance: { type: "integer", minimum: 1, maximum: 6 },
        },
      },
      aspect_ratio: { type: "string", enum: ["1:1", "16:9", "9:16"] },
      output_format: { type: "string", enum: ["jpg", "png"] },
    },
  },
};

const modelInfo = (openapi_schema: unknown) => ({
  latest_version: { id: "v1", openapi_schema },
});

let client: Client;

beforeEach(async () => {
  clearModelInputSchemaCache();
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createServer().connect(serverSide);
  client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(clientSide);
});

afterEach(async () => {
  await client.close();
  vi.clearAllMocks();
  replicateStub.run.mockReset();
  replicateStub.models.get.mockReset();
  replicateStub.predictions.create.mockReset();
});

const runInputs = () =>
  replicateStub.run.mock.calls.map((call) => JSON.stringify(call[1].input));

/**
 * The request body of the first predictions.create call. `signal` is a client
 * option (the replicate client strips it before sending), not model input.
 */
function createBody() {
  const { signal: _signal, ...body } = replicateStub.predictions.create.mock
    .calls[0][0] as Record<string, unknown>;
  return body;
}

describe("model allowlist", () => {
  it("keeps every previously allowed image model and adds current FLUX models", () => {
    for (const id of [
      "black-forest-labs/flux-schnell",
      "google/imagen-4",
      "black-forest-labs/flux-kontext-pro",
      "ideogram-ai/ideogram-v3-turbo",
      "black-forest-labs/flux-1.1-pro",
      "black-forest-labs/flux-dev",
      "black-forest-labs/flux-3.1-image",
      "black-forest-labs/flux-2-pro",
      "black-forest-labs/flux-1.1-pro-ultra",
      "black-forest-labs/flux-krea-dev",
    ]) {
      expect(IMAGE_GENERATION_MODEL_IDS).toContain(id);
    }
    expect(IMAGE_GENERATION_MODEL_IDS[0]).toBe("black-forest-labs/flux-schnell");
  });
});

describe("flux-schnell payloads are unchanged", () => {
  // Captured from the tools before schema-driven filtering was added.
  it("sends byte-for-byte the same input and never fetches a schema", async () => {
    replicateStub.run.mockImplementation(async () => [
      fileOutput("https://replicate.delivery/a.webp"),
    ]);
    replicateStub.predictions.create.mockResolvedValue({ id: "p1" });

    const image = await client.callTool({
      name: "generate_image",
      arguments: { prompt: "a red fox", seed: 7 },
    });
    await client.callTool({
      name: "generate_multiple_images",
      arguments: { prompts: ["a", "b"] },
    });
    await client.callTool({
      name: "generate_image_variants",
      arguments: { prompt: "cat", num_variants: 2, seed: 10 },
    });
    await client.callTool({
      name: "create_prediction",
      arguments: { prompt: "dog", aspect_ratio: "16:9" },
    });

    const tail =
      '"go_fast":true,"megapixels":"1","aspect_ratio":"1:1","output_format":"webp","output_quality":80,"num_inference_steps":4,"disable_safety_checker":false}';
    expect(replicateStub.run.mock.calls.map((c) => c[0])).toEqual(
      Array(5).fill("black-forest-labs/flux-schnell")
    );
    expect(runInputs()).toEqual([
      '{"prompt":"a red fox","num_outputs":1,"seed":7,' + tail,
      '{"prompt":"a",' + tail,
      '{"prompt":"b",' + tail,
      '{"prompt":"cat","seed":10,' + tail,
      '{"prompt":"cat","seed":11,' + tail,
    ]);
    expect(JSON.stringify(createBody())).toBe(
      '{"model":"black-forest-labs/flux-schnell","input":{"prompt":"dog","num_outputs":1,"go_fast":true,"megapixels":"1","aspect_ratio":"16:9","output_format":"webp","output_quality":80,"num_inference_steps":4,"disable_safety_checker":false}}'
    );
    expect(replicateStub.models.get).not.toHaveBeenCalled();
    expect(image.structuredContent).toMatchObject({ format: "webp" });
  });
});

describe("other models get schema-filtered input", () => {
  it("sends only declared, in-range fields and caches the schema per model", async () => {
    replicateStub.models.get.mockResolvedValue(modelInfo(cogSchema));
    // This model returns a single file, not a list.
    replicateStub.run.mockResolvedValue(fileOutput("https://replicate.delivery/out.jpg"));

    const first = await client.callTool({
      name: "generate_image",
      arguments: {
        prompt: "a lighthouse",
        model_id: "black-forest-labs/flux-2-pro",
        seed: 3,
        aspect_ratio: "16:9",
      },
    });
    await client.callTool({
      name: "generate_image",
      arguments: {
        prompt: "a harbor",
        model_id: "black-forest-labs/flux-2-pro",
        aspect_ratio: "21:9",
        output_format: "png",
      },
    });

    expect(first.isError).toBeFalsy();
    // go_fast, megapixels, num_outputs, num_inference_steps and
    // disable_safety_checker are not declared; output_format "webp" is not in
    // the model's enum, so the model's default applies.
    expect(runInputs()).toEqual([
      '{"prompt":"a lighthouse","seed":3,"aspect_ratio":"16:9","output_quality":80}',
      '{"prompt":"a harbor","output_format":"png","output_quality":80}',
    ]);
    expect(replicateStub.models.get).toHaveBeenCalledTimes(1);
    expect(replicateStub.models.get).toHaveBeenCalledWith("black-forest-labs", "flux-2-pro");

    // The reported format and MIME type follow the file the model returned.
    expect(first.structuredContent).toMatchObject({
      url: "https://replicate.delivery/out.jpg",
      format: "jpg",
    });
    const content = first.content as { type: string; mimeType?: string; text?: string }[];
    expect(content.find((c) => c.type === "image")?.mimeType).toBe("image/jpeg");
    expect(content.at(-1)?.text).toBe(
      "Generated by black-forest-labs/flux-2-pro with prompt: a lighthouse"
    );
  });

  it("fetches the schema once for a batch and filters every prompt", async () => {
    replicateStub.models.get.mockResolvedValue(modelInfo(cogSchema));
    replicateStub.run.mockImplementation(async () => [
      fileOutput("https://replicate.delivery/b.png"),
    ]);

    const result = await client.callTool({
      name: "generate_multiple_images",
      arguments: { prompts: ["x", "y", "z"], model_id: "google/imagen-4" },
    });

    expect(result.isError).toBeFalsy();
    expect(replicateStub.models.get).toHaveBeenCalledTimes(1);
    expect(runInputs()).toEqual([
      '{"prompt":"x","aspect_ratio":"1:1","output_quality":80}',
      '{"prompt":"y","aspect_ratio":"1:1","output_quality":80}',
      '{"prompt":"z","aspect_ratio":"1:1","output_quality":80}',
    ]);
    expect(result.structuredContent).toMatchObject({ format: "png" });
  });

  it("filters create_prediction and generate_image_variants input too", async () => {
    replicateStub.models.get.mockResolvedValue(modelInfo(cogSchema));
    replicateStub.predictions.create.mockResolvedValue({ id: "p1" });
    replicateStub.run.mockImplementation(async () => fileOutput("https://replicate.delivery/v.jpg"));

    await client.callTool({
      name: "create_prediction",
      arguments: { prompt: "dog", model_id: "black-forest-labs/flux-dev" },
    });
    await client.callTool({
      name: "generate_image_variants",
      arguments: { prompt: "cat", num_variants: 2, seed: 1, model_id: "black-forest-labs/flux-dev" },
    });

    expect(createBody()).toEqual({
      model: "black-forest-labs/flux-dev",
      input: { prompt: "dog", aspect_ratio: "1:1", output_quality: 80 },
    });
    expect(runInputs()).toEqual([
      '{"prompt":"cat","seed":1,"aspect_ratio":"1:1","output_quality":80}',
      '{"prompt":"cat","seed":2,"aspect_ratio":"1:1","output_quality":80}',
    ]);
    expect(replicateStub.models.get).toHaveBeenCalledTimes(1);
  });

  it("falls back to the full input when the schema cannot be fetched, and retries later", async () => {
    replicateStub.models.get.mockRejectedValue(new Error("network down"));
    replicateStub.run.mockImplementation(async () => [
      fileOutput("https://replicate.delivery/c.webp"),
    ]);

    const result = await client.callTool({
      name: "generate_image",
      arguments: { prompt: "a fox", model_id: "black-forest-labs/flux-krea-dev" },
    });
    expect(result.isError).toBeFalsy();
    expect(runInputs()[0]).toBe(
      '{"prompt":"a fox","num_outputs":1,"go_fast":true,"megapixels":"1","aspect_ratio":"1:1","output_format":"webp","output_quality":80,"num_inference_steps":4,"disable_safety_checker":false}'
    );

    replicateStub.models.get.mockResolvedValue(modelInfo(cogSchema));
    await client.callTool({
      name: "generate_image",
      arguments: { prompt: "a fox", model_id: "black-forest-labs/flux-krea-dev" },
    });
    expect(replicateStub.models.get).toHaveBeenCalledTimes(2);
    expect(runInputs()[1]).toBe('{"prompt":"a fox","aspect_ratio":"1:1","output_quality":80}');
  });

  it("falls back to the full input when the model publishes no schema", async () => {
    replicateStub.models.get.mockResolvedValue({ latest_version: null });
    replicateStub.run.mockImplementation(async () => [
      fileOutput("https://replicate.delivery/d.webp"),
    ]);
    await client.callTool({
      name: "generate_image",
      arguments: { prompt: "a fox", model_id: "black-forest-labs/flux-1.1-pro-ultra" },
    });
    expect(JSON.parse(runInputs()[0])).toHaveProperty("go_fast", true);
  });
});

describe("fitInputToSchema", () => {
  const schema = parseInputSchema(cogSchema)!;

  it("keeps prompt even when the schema would reject or omit it", () => {
    expect(fitInputToSchema({ prompt: "" }, { ...schema, properties: {} })).toEqual({
      prompt: "",
    });
  });

  it("drops values outside enum, bounds or type and omits undefined", () => {
    expect(
      fitInputToSchema(
        {
          prompt: "p",
          seed: 1.5,
          aspect_ratio: "4:3",
          output_quality: 101,
          safety_tolerance: 6,
          unknown_field: true,
          output_format: undefined,
        },
        schema
      )
    ).toEqual({ prompt: "p", safety_tolerance: 6 });
  });

  it("understands OpenAPI 3.1 exclusive bounds, anyOf and nullable", () => {
    const s = {
      definitions: {},
      properties: {
        a: { type: "number", exclusiveMinimum: 0, exclusiveMaximum: 1 },
        b: { anyOf: [{ type: "integer" }, { type: "null" }] },
        c: { type: "string", nullable: true },
        d: { type: "number", minimum: 0, exclusiveMinimum: true },
      },
    };
    expect(fitInputToSchema({ prompt: "p", a: 0.5, b: null, c: null, d: 0 }, s)).toEqual({
      prompt: "p",
      a: 0.5,
      b: null,
      c: null,
    });
    expect(fitInputToSchema({ prompt: "p", a: 1, b: "x" }, s)).toEqual({ prompt: "p" });
  });

  it("returns null for documents without an Input schema", () => {
    expect(parseInputSchema(null)).toBeNull();
    expect(parseInputSchema({ components: { schemas: {} } })).toBeNull();
    expect(parseInputSchema("No schema")).toBeNull();
  });
});
