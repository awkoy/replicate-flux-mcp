import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";

// No network: every Replicate call goes to this stub.
const replicateStub = {
  run: vi.fn(),
  predictions: { get: vi.fn(), create: vi.fn(), list: vi.fn(), cancel: vi.fn() },
  models: { get: vi.fn() },
  request: vi.fn(),
  paginate: vi.fn(async function* () {}),
};
const pollStub = vi.fn();
vi.mock("../src/services/replicate.js", () => ({
  replicate: replicateStub,
  pollForCompletion: pollStub,
}));

const { createServer } = await import("../src/server/index.js");

const fileOutput = (url: string) => ({
  url: () => url,
  blob: async () => new Blob([Buffer.from("fake-image-bytes")]),
});

let client: Client;

beforeEach(async () => {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createServer().connect(serverSide);
  client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(clientSide);
});

afterEach(async () => {
  await client.close();
  vi.clearAllMocks();
});

type Schema = { properties?: Record<string, Record<string, unknown>>; required?: string[] };

describe("public interface", () => {
  // Captured from v0.4.1 (MCP SDK v1). Tool names, parameter names, types,
  // enums, defaults and bounds must stay compatible across SDK upgrades.
  const baseline = JSON.parse(
    readFileSync(new URL("./fixtures/tool-inputs.v0.4.1.json", import.meta.url), "utf8")
  ) as Record<string, { required: string[]; properties: Record<string, Record<string, unknown>> }>;

  it("lists every v0.4.1 tool, each tool with title, description and annotations", async () => {
    const { tools } = await client.listTools();
    // Tools added after v0.4.1 are allowed; none of the originals may go.
    expect(tools.map((t) => t.name)).toEqual(expect.arrayContaining(Object.keys(baseline)));
    for (const tool of tools) {
      expect(tool.title, tool.name).toBeTruthy();
      expect(tool.description, tool.name).toBeTruthy();
      expect(tool.annotations, tool.name).toBeDefined();
    }
  });

  it("keeps every tool's input parameters compatible with v0.4.1", async () => {
    const { tools } = await client.listTools();
    for (const tool of tools) {
      const schema = tool.inputSchema as Schema;
      const expected = baseline[tool.name];
      if (!expected) continue; // added after v0.4.1, not pinned here
      expect((schema.required ?? []).slice().sort(), tool.name).toEqual(expected.required);
      expect(Object.keys(schema.properties ?? {}).sort(), tool.name).toEqual(
        Object.keys(expected.properties)
      );
      for (const [name, want] of Object.entries(expected.properties)) {
        expect(schema.properties?.[name], `${tool.name}.${name}`).toMatchObject(want);
      }
    }
  });

  it("lists the prompts and resource templates", async () => {
    const { prompts } = await client.listPrompts();
    expect(prompts.map((p) => p.name).sort()).toEqual([
      "isometric-diagram",
      "logo",
      "portrait",
      "product-shot",
      "svg-icon",
    ]);
    const { resourceTemplates } = await client.listResourceTemplates();
    expect(resourceTemplates.map((t) => t.uriTemplate).sort()).toEqual([
      "images://{id}",
      "predictions://{id}",
      "svglist://{id}",
    ]);
  });
});

describe("tool calls (Replicate mocked)", () => {
  it("generate_image returns the URL, an inline image and structured content", async () => {
    replicateStub.run.mockResolvedValueOnce([fileOutput("https://replicate.delivery/x.webp")]);

    const result = await client.callTool({
      name: "generate_image",
      arguments: { prompt: "a red fox", seed: 7 },
    });

    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toEqual({
      url: "https://replicate.delivery/x.webp",
      prompt: "a red fox",
      format: "webp",
      aspect_ratio: "1:1",
      seed: 7,
    });
    const content = result.content as { type: string; mimeType?: string }[];
    expect(content.some((c) => c.type === "image" && c.mimeType === "image/webp")).toBe(true);

    // Defaults are applied and the request's abort signal reaches Replicate.
    const [modelId, options] = replicateStub.run.mock.calls[0];
    expect(modelId).toBe("black-forest-labs/flux-schnell");
    expect(options.input).toMatchObject({ prompt: "a red fox", seed: 7, num_outputs: 1 });
    expect(options.input).not.toHaveProperty("support_image_mcp_response_type");
    expect(options.signal).toBeInstanceOf(AbortSignal);
  });

  it("support_image_mcp_response_type=false skips the inline image", async () => {
    replicateStub.run.mockResolvedValueOnce([fileOutput("https://replicate.delivery/y.png")]);
    const result = await client.callTool({
      name: "generate_image",
      arguments: { prompt: "logo", output_format: "png", support_image_mcp_response_type: false },
    });
    expect((result.content as { type: string }[]).every((c) => c.type === "text")).toBe(true);
  });

  it("run_model refuses a model outside the allowlist without calling Replicate", async () => {
    const result = await client.callTool({ name: "run_model", arguments: { model_id: "evil/model" } });
    expect(result.isError).toBe(true);
    const text = (result.content as { text: string }[])[0].text;
    expect(text).toContain("not in the allowlist");
    expect(text).toContain("\nFix: ");
    expect(replicateStub.run).not.toHaveBeenCalled();
  });

  it("a Replicate 422 comes back as a tool error with a fix hint", async () => {
    replicateStub.predictions.create.mockRejectedValueOnce(
      Object.assign(new Error("Request failed with status 422 Unprocessable Entity"), {
        name: "ApiError",
        response: { status: 422 },
      })
    );
    const result = await client.callTool({
      name: "run_replicate_model",
      arguments: { model: "stability-ai/sdxl", input: { prompt: "x" } },
    });
    expect(result.isError).toBe(true);
    expect((result.content as { text: string }[])[0].text).toContain("get_model_schema");
  });

  it("invalid arguments are rejected before Replicate is called", async () => {
    const result = await client.callTool({ name: "generate_image", arguments: { prompt: "" } }).catch(
      (error: unknown) => ({ isError: true, content: [{ type: "text", text: String(error) }] })
    );
    expect(result.isError).toBe(true);
    expect(replicateStub.run).not.toHaveBeenCalled();
  });
});

const textOf = (result: { content?: unknown }) =>
  (result.content as { type: string; text?: string }[]).map((c) => c.text ?? "").join("\n");

describe("create_prediction (Replicate mocked)", () => {
  it("on timeout returns the prediction id, its status and a get_prediction hint", async () => {
    replicateStub.predictions.create.mockResolvedValueOnce({ id: "p1", status: "starting" });
    pollStub.mockResolvedValueOnce({ prediction: { id: "p1", status: "processing" }, done: false });

    const result = await client.callTool({ name: "create_prediction", arguments: { prompt: "x" } });

    expect(result.isError).toBeFalsy();
    const text = textOf(result);
    expect(text).toContain("p1");
    expect(text).toContain('"processing"');
    expect(text).toContain("get_prediction");
    expect(text).not.toContain("Processing timed out");
    // The create request is not aborted mid-flight (that would lose the id);
    // the client's abort signal goes to the poller, which cancels.
    expect(replicateStub.predictions.create.mock.calls[0][0]).not.toHaveProperty("signal");
    expect(pollStub.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
  });

  it("returns the finished prediction on success", async () => {
    replicateStub.predictions.create.mockResolvedValueOnce({ id: "p2", status: "starting" });
    pollStub.mockResolvedValueOnce({
      prediction: { id: "p2", status: "succeeded", output: ["https://replicate.delivery/a.webp"] },
      done: true,
    });
    const result = await client.callTool({ name: "create_prediction", arguments: { prompt: "x" } });
    expect(result.isError).toBeFalsy();
    expect(JSON.parse((result.content as { text: string }[])[0].text).status).toBe("succeeded");
  });

  it.each(["failed", "canceled", "aborted"])("reports a %s prediction as a tool error", async (status) => {
    replicateStub.predictions.create.mockResolvedValueOnce({ id: "p3", status: "starting" });
    pollStub.mockResolvedValueOnce({ prediction: { id: "p3", status, error: "boom" }, done: true });
    const result = await client.callTool({ name: "create_prediction", arguments: { prompt: "x" } });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain(`status "${status}"`);
  });
});

describe("prediction_list (Replicate mocked)", () => {
  const preds = (n: number, from = 0) =>
    Array.from({ length: n }, (_, i) => ({ id: `id${from + i}`, status: "succeeded" }));

  it("says more exist when the list was truncated to limit", async () => {
    replicateStub.predictions.list.mockResolvedValueOnce({ results: preds(5) });
    const result = await client.callTool({ name: "prediction_list", arguments: { limit: 2 } });
    const [summary, json] = result.content as { text: string }[];
    expect(summary.text).toContain("Showing the 2 most recent predictions");
    expect(summary.text).toContain("more exist");
    expect(summary.text).not.toMatch(/page \d+ of/);
    expect(JSON.parse(json.text)).toHaveLength(2);
  });

  it("says more exist when Replicate has another page", async () => {
    replicateStub.predictions.list.mockResolvedValueOnce({ results: preds(2), next: "https://api/next" });
    const result = await client.callTool({ name: "prediction_list", arguments: { limit: 2 } });
    expect((result.content as { text: string }[])[0].text).toContain("more exist");
    expect(replicateStub.request).not.toHaveBeenCalled();
  });

  it("follows next pages until limit and reports when there are no more", async () => {
    replicateStub.predictions.list.mockResolvedValueOnce({ results: preds(2), next: "https://api/next" });
    replicateStub.request.mockResolvedValueOnce({ json: async () => ({ results: preds(1, 2) }) });
    const result = await client.callTool({ name: "prediction_list", arguments: { limit: 10 } });
    const [summary, json] = result.content as { text: string }[];
    expect(summary.text).toContain("Showing the 3 most recent predictions; there are no more.");
    expect(JSON.parse(json.text).map((p: { id: string }) => p.id)).toEqual(["id0", "id1", "id2"]);
    expect(replicateStub.request.mock.calls[0][0]).toBe("https://api/next");
  });
});

describe("resources (Replicate mocked)", () => {
  const prediction = (id: string, model: string, extra: Record<string, unknown> = {}) => ({
    id,
    model,
    status: "succeeded",
    data_removed: false,
    ...extra,
  });

  beforeEach(() => {
    replicateStub.paginate.mockImplementation(async function* () {
      yield [
        prediction("a", "black-forest-labs/flux-schnell", { output: ["https://r.d/a.webp"] }),
        prediction("b", "google/imagen-4", { output: "https://r.d/b.png" }),
        prediction("c", "black-forest-labs/flux-dev", { input: { output_format: "jpg" } }),
        prediction("d", "recraft-ai/recraft-v3-svg", { output: "https://r.d/d.svg" }),
        prediction("e", "black-forest-labs/flux-schnell", { status: "failed" }),
        prediction("f", "black-forest-labs/flux-schnell", { data_removed: true }),
        prediction("g", "someone/other-model", { output: ["https://r.d/g.png"] }),
      ];
    });
  });

  afterEach(() => {
    replicateStub.paginate.mockImplementation(async function* () {});
    vi.unstubAllGlobals();
  });

  it("images:// lists succeeded predictions of any supported image model with their real MIME type", async () => {
    const { resources } = await client.listResources();
    const images = resources.filter((r) => r.uri.startsWith("images://"));
    expect(images.map((r) => [r.uri, r.mimeType])).toEqual([
      ["images://a", "image/webp"],
      ["images://b", "image/png"],
      ["images://c", "image/jpeg"],
    ]);
    const svgs = resources.filter((r) => r.uri.startsWith("svglist://"));
    expect(svgs.map((r) => [r.uri, r.mimeType])).toEqual([["svglist://d", "image/svg+xml"]]);
  });

  it("images:// read uses the response content-type, also for single-URL outputs", async () => {
    replicateStub.predictions.get.mockResolvedValueOnce(
      prediction("b", "google/imagen-4", { output: "https://r.d/b.png" })
    );
    const fetchMock = vi.fn(async () =>
      new Response(Buffer.from("bytes"), { headers: { "content-type": "image/webp" } })
    );
    vi.stubGlobal("fetch", fetchMock);

    const { contents } = await client.readResource({ uri: "images://b" });
    expect(fetchMock.mock.calls[0][0]).toBe("https://r.d/b.png");
    expect(contents[0]).toMatchObject({
      mimeType: "image/webp",
      blob: Buffer.from("bytes").toString("base64"),
    });
  });
});
