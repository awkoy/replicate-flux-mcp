import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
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
    replicateStub.run.mockRejectedValueOnce(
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
