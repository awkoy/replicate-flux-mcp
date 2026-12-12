import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";

/**
 * How the features meet on the real run path: version pinning, local input
 * files, the wait limit and output shaping all go through one
 * predictions.create call. Only the Replicate client is stubbed.
 */
const replicateStub = {
  files: { create: vi.fn() },
  run: vi.fn(),
  request: vi.fn(),
  fetch: vi.fn(),
  predictions: { get: vi.fn(), create: vi.fn(), list: vi.fn(), cancel: vi.fn() },
  models: { get: vi.fn(), versions: { get: vi.fn() } },
  paginate: vi.fn(async function* () {}),
};
const pollStub = vi.fn();
vi.mock("../src/services/replicate.js", () => ({
  replicate: replicateStub,
  pollForCompletion: pollStub,
}));

const { createServer } = await import("../src/server/index.js");
const { CONFIG } = await import("../src/config/index.js");
const { clearModelRefCache } = await import("../src/utils/modelRef.js");
const { createPrediction, runPrediction } = await import("../src/services/runPrediction.js");

type Content = { type: string; text?: string };
const texts = (result: { content?: unknown }) =>
  (result.content as Content[]).filter((c) => c.type === "text").map((c) => c.text ?? "");

const VERSION = "a".repeat(64);
const communityModel = (output?: Record<string, unknown>) => ({
  owner: "someone",
  name: "thing",
  is_official: false,
  latest_version: {
    id: VERSION,
    openapi_schema: output ? { components: { schemas: { Output: output } } } : undefined,
  },
});
const prediction = (fields: Record<string, unknown>) => ({
  id: "p1",
  model: "someone/thing",
  status: "succeeded",
  created_at: "2026-12-11T10:00:00.000Z",
  ...fields,
});

let client: Client;
let dir: string;
const saved = {
  inputDir: CONFIG.inputDir,
  maxWaitMs: CONFIG.maxWaitMs,
};

beforeEach(async () => {
  clearModelRefCache();
  dir = await realpath(await mkdtemp(join(tmpdir(), "rfm-integration-")));
  pollStub.mockImplementation(async (p: { status: string }) => ({
    prediction: p,
    done: ["succeeded", "failed", "canceled", "aborted"].includes(p.status),
  }));
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createServer().connect(serverSide);
  client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(clientSide);
});

afterEach(async () => {
  await client.close();
  await rm(dir, { recursive: true, force: true });
  CONFIG.inputDir = saved.inputDir;
  CONFIG.maxWaitMs = saved.maxWaitMs;
  CONFIG.modelAllowlistConfigured = false;
  CONFIG.modelAllowlist = [];
  vi.resetAllMocks();
});

const run = (args: Record<string, unknown>) =>
  client.callTool({ name: "run_replicate_model", arguments: args });

describe("run_replicate_model on a community model", () => {
  it("pins the version, uploads a file:// input and creates one prediction", async () => {
    CONFIG.inputDir = dir;
    await writeFile(join(dir, "cat.png"), "png-bytes");
    replicateStub.models.get.mockResolvedValue(communityModel());
    replicateStub.files.create.mockResolvedValue({
      urls: { get: "https://api.replicate.com/v1/files/f1" },
    });
    replicateStub.predictions.create.mockResolvedValue(prediction({ output: "done" }));

    const result = await run({
      model: "someone/thing",
      input: { prompt: "a cat", image: "file://cat.png" },
    });

    expect(result.isError).toBeFalsy();
    expect(replicateStub.models.get).toHaveBeenCalledTimes(1);
    expect(replicateStub.files.create).toHaveBeenCalledTimes(1);
    expect(replicateStub.predictions.create).toHaveBeenCalledTimes(1);
    const created = replicateStub.predictions.create.mock.calls[0][0];
    expect(created.version).toBe(VERSION);
    expect(created.model).toBeUndefined();
    expect(created.input).toEqual({
      prompt: "a cat",
      image: "https://api.replicate.com/v1/files/f1",
    });
    expect(replicateStub.run).not.toHaveBeenCalled();
    expect(texts(result).join("\n")).toContain(`Version: ${VERSION}`);
  });

  it("uploads nothing and creates nothing when the model lookup fails", async () => {
    CONFIG.inputDir = dir;
    await writeFile(join(dir, "cat.png"), "png-bytes");
    replicateStub.models.get.mockRejectedValue(
      Object.assign(new Error("Request failed with status 404"), { response: { status: 404 } })
    );

    const result = await run({ model: "someone/thing", input: { image: "file://cat.png" } });

    expect(result.isError).toBe(true);
    expect(replicateStub.files.create).not.toHaveBeenCalled();
    expect(replicateStub.predictions.create).not.toHaveBeenCalled();
  });

  it("hands back the prediction id, and cancels nothing, when the wait limit runs out", async () => {
    CONFIG.maxWaitMs = 5_000;
    replicateStub.models.get.mockResolvedValue(communityModel());
    replicateStub.predictions.create.mockResolvedValue(prediction({ status: "processing" }));

    const result = await run({ model: "someone/thing", input: { prompt: "x" } });

    expect(result.isError).toBeFalsy();
    const text = texts(result).join("\n");
    expect(text).toContain("p1");
    expect(text).toContain("get_prediction");
    expect(replicateStub.predictions.create.mock.calls[0][0].version).toBe(VERSION);
    expect(replicateStub.predictions.cancel).not.toHaveBeenCalled();
  });
});

describe("text output follows the model's output schema", () => {
  it("joins a language model's streamed pieces into one block", async () => {
    replicateStub.models.get.mockResolvedValue(
      communityModel({
        type: "array",
        items: { type: "string" },
        "x-cog-array-type": "iterator",
        "x-cog-array-display": "concatenate",
      })
    );
    replicateStub.predictions.create.mockResolvedValue(
      prediction({ output: ["cat", "dog"] })
    );

    const result = await run({ model: "someone/thing", input: { prompt: "x" } });

    expect(texts(result)[0]).toBe("catdog");
  });

  it("keeps a plain list of strings apart", async () => {
    replicateStub.models.get.mockResolvedValue(
      communityModel({ type: "array", items: { type: "string" } })
    );
    replicateStub.predictions.create.mockResolvedValue(
      prediction({ output: ["cat", "dog"] })
    );

    const result = await run({ model: "someone/thing", input: { prompt: "x" } });

    const all = texts(result).join("\n");
    expect(all).not.toContain("catdog");
    expect(all).toContain("cat");
    expect(all).toContain("dog");
  });
});

describe("start_prediction", () => {
  const start = (model: string) =>
    client.callTool({ name: "start_prediction", arguments: { model, input: { prompt: "x" } } });

  it("pins the latest version of a community model", async () => {
    replicateStub.models.get.mockResolvedValue(communityModel());
    replicateStub.predictions.create.mockResolvedValue(prediction({ status: "starting" }));

    const result = await start("someone/thing");

    expect(result.isError).toBeFalsy();
    expect(replicateStub.predictions.create).toHaveBeenCalledTimes(1);
    expect(replicateStub.predictions.create.mock.calls[0][0].version).toBe(VERSION);
    expect((result.structuredContent as { id: string }).id).toBe("p1");
  });

  it("checks REPLICATE_MODEL_ALLOWLIST before any request", async () => {
    CONFIG.modelAllowlistConfigured = true;
    CONFIG.modelAllowlist = ["someone/allowed"];

    const result = await start("someone/thing");

    expect(result.isError).toBe(true);
    expect(replicateStub.models.get).not.toHaveBeenCalled();
    expect(replicateStub.predictions.create).not.toHaveBeenCalled();
  });
});

describe("review fixes", () => {
  const OTHER = "b".repeat(64);
  const notFound = Object.assign(new Error("not found"), { response: { status: 404 } });

  it("an explicit version must belong to the allowlisted model", async () => {
    CONFIG.modelAllowlistConfigured = true;
    CONFIG.modelAllowlist = ["someone/thing"];
    replicateStub.models.versions.get.mockRejectedValue(notFound);

    for (const name of ["run_replicate_model", "start_prediction"]) {
      const result = await client.callTool({
        name,
        arguments: { model: `someone/thing:${OTHER}`, input: { prompt: "x" } },
      });
      expect(result.isError).toBe(true);
      expect(texts(result).join("\n")).toContain("is not a version of 'someone/thing'");
    }
    expect(replicateStub.models.versions.get).toHaveBeenCalledWith(
      "someone",
      "thing",
      OTHER,
      expect.anything()
    );
    expect(replicateStub.predictions.create).not.toHaveBeenCalled();
  });

  it("a version that does belong runs, and an unverifiable one does not", async () => {
    CONFIG.modelAllowlistConfigured = true;
    CONFIG.modelAllowlist = ["someone/thing"];
    replicateStub.models.versions.get.mockResolvedValueOnce({ id: VERSION });
    replicateStub.predictions.create.mockResolvedValue(prediction({ output: "ok" }));

    const ok = await run({ model: `someone/thing:${VERSION}`, input: { prompt: "x" } });
    expect(ok.isError).toBeFalsy();
    expect(replicateStub.predictions.create).toHaveBeenCalledTimes(1);

    replicateStub.models.versions.get.mockRejectedValueOnce(new Error("network down"));
    const failed = await run({ model: `someone/thing:${VERSION}`, input: { prompt: "x" } });
    expect(failed.isError).toBe(true);
    expect(replicateStub.predictions.create).toHaveBeenCalledTimes(1);
  });

  it("without an allowlist an explicit version costs no extra request", async () => {
    replicateStub.predictions.create.mockResolvedValue(prediction({ output: "ok" }));
    await run({ model: `someone/thing:${VERSION}`, input: { prompt: "x" } });
    expect(replicateStub.models.versions.get).not.toHaveBeenCalled();
  });

  it("creates nothing for a request that is already cancelled", async () => {
    const aborted = AbortSignal.abort();
    await expect(
      createPrediction(`someone/thing:${VERSION}`, {}, { signal: aborted })
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(replicateStub.predictions.create).not.toHaveBeenCalled();
    expect(replicateStub.predictions.cancel).not.toHaveBeenCalled();
  });

  it("time spent before the create comes off the wait budget", async () => {
    replicateStub.predictions.create.mockResolvedValue(prediction({ status: "processing" }));
    pollStub.mockResolvedValue({ prediction: prediction({ status: "processing" }), done: false });

    await runPrediction(`someone/thing:${VERSION}`, {}, {
      preferWait: 60,
      maxWaitMs: 50_000,
      startedAt: Date.now() - 40_000,
    });

    const wait = replicateStub.predictions.create.mock.calls[0][0].wait;
    expect(wait).toBeGreaterThanOrEqual(9);
    expect(wait).toBeLessThanOrEqual(10);
    const { timeoutMs } = pollStub.mock.calls[0][1];
    expect(timeoutMs).toBeLessThanOrEqual(10_000);
  });

  it("edit_image uploads nothing when an option is refused", async () => {
    CONFIG.inputDir = dir;
    await writeFile(join(dir, "in.png"), "png-bytes");
    replicateStub.models.get.mockResolvedValue({
      latest_version: {
        openapi_schema: {
          components: {
            schemas: {
              Input: {
                properties: {
                  prompt: { type: "string" },
                  input_image: { type: "string", format: "uri" },
                  safety_tolerance: { type: "integer", minimum: 0, maximum: 2 },
                },
              },
            },
          },
        },
      },
    });

    const result = await client.callTool({
      name: "edit_image",
      arguments: { prompt: "blue", image: "file://in.png", safety_tolerance: 6 },
    });

    expect(result.isError).toBe(true);
    expect(replicateStub.files.create).not.toHaveBeenCalled();
    expect(replicateStub.run).not.toHaveBeenCalled();
  });
});
