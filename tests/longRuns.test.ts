import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";

// No network: every Replicate call goes to this stub.
const replicateStub = {
  run: vi.fn(),
  request: vi.fn(),
  fetch: vi.fn(),
  predictions: { get: vi.fn(), create: vi.fn(), list: vi.fn(), cancel: vi.fn() },
  models: { get: vi.fn() },
  paginate: vi.fn(async function* () {}),
};
const pollStub = vi.fn();
vi.mock("../src/services/replicate.js", () => ({
  replicate: replicateStub,
  pollForCompletion: pollStub,
}));

const { createServer } = await import("../src/server/index.js");
const { CONFIG } = await import("../src/config/index.js");
const { resolveMaxWaitMs } = await import("../src/config/maxWait.js");
const { createFileOutput, toFileOutputs } = await import("../src/utils/fileOutput.js");
const { summarizePrediction } = await import("../src/utils/predictionText.js");

type Content = { type: string; text?: string };
const texts = (result: { content?: unknown }) =>
  (result.content as Content[]).filter((c) => c.type === "text").map((c) => c.text ?? "");
const allText = (result: { content?: unknown }) => texts(result).join("\n");

const prediction = (fields: Record<string, unknown>) => ({
  id: "p1",
  model: "someone/video",
  status: "starting",
  created_at: "2026-12-11T10:00:00.000Z",
  data_removed: false,
  ...fields,
});

let client: Client;
const defaultMaxWait = CONFIG.maxWaitMs;

beforeEach(async () => {
  // By default polling just reports back what it was given.
  pollStub.mockImplementation(async (p: { status: string }) => ({
    prediction: p,
    done: ["succeeded", "failed", "canceled", "aborted"].includes(p.status),
  }));
  replicateStub.fetch.mockImplementation(
    async () => new Response("bytes", { headers: { "content-type": "video/mp4" } })
  );
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createServer().connect(serverSide);
  client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(clientSide);
});

afterEach(async () => {
  await client.close();
  CONFIG.maxWaitMs = defaultMaxWait;
  CONFIG.modelAllowlistConfigured = false;
  CONFIG.modelAllowlist = [];
  vi.resetAllMocks();
});

describe("REPLICATE_MAX_WAIT_SECONDS", () => {
  it("defaults to 50 s, 0 means no limit, junk falls back to the default", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(resolveMaxWaitMs(undefined)).toBe(50_000);
    expect(resolveMaxWaitMs(" ")).toBe(50_000);
    expect(resolveMaxWaitMs("120")).toBe(120_000);
    expect(resolveMaxWaitMs("0")).toBe(Infinity);
    expect(error).not.toHaveBeenCalled();
    expect(resolveMaxWaitMs("1.5")).toBe(50_000);
    expect(resolveMaxWaitMs("-3")).toBe(50_000);
    expect(error).toHaveBeenCalledTimes(2);
    error.mockRestore();
  });
});

describe("FileOutput for self-polled predictions", () => {
  it("downloads nothing until read, then behaves like the client's FileOutput", async () => {
    const fetchFile = vi.fn(
      async () => new Response("abc", { headers: { "content-type": "audio/mpeg" } })
    );
    const out = createFileOutput("https://replicate.delivery/a/song.mp3", fetchFile);
    expect(fetchFile).not.toHaveBeenCalled();
    expect(out.url()).toBeInstanceOf(URL);
    expect(String(out)).toBe("https://replicate.delivery/a/song.mp3");
    expect(out).toBeInstanceOf(ReadableStream);

    const blob = await out.blob();
    expect(await blob.text()).toBe("abc");
    expect(blob.type).toBe("audio/mpeg");
    expect(fetchFile).toHaveBeenCalledTimes(1);
  });

  it("turns https: and data: strings at any depth into FileOutputs, like replicate.run", () => {
    const fetchFile = vi.fn();
    const out = toFileOutputs(
      { video: "https://replicate.delivery/v.mp4", frames: ["data:image/png;base64,AA"], text: "hi", n: 3 },
      fetchFile
    ) as Record<string, unknown>;
    expect(typeof (out.video as { blob?: unknown }).blob).toBe("function");
    expect(typeof ((out.frames as unknown[])[0] as { url?: unknown }).url).toBe("function");
    expect(out.text).toBe("hi");
    expect(out.n).toBe(3);
    expect(fetchFile).not.toHaveBeenCalled();
  });

  it("a failed download rejects blob()", async () => {
    const out = createFileOutput(
      "https://replicate.delivery/gone.mp4",
      async () => new Response("nope", { status: 404 })
    );
    await expect(out.blob()).rejects.toThrow("status 404");
  });
});

describe("run_replicate_model time budget", () => {
  it("returns the output when the prediction finishes in time", async () => {
    replicateStub.predictions.create.mockResolvedValueOnce(
      prediction({ status: "succeeded", output: "https://replicate.delivery/out.mp4" })
    );
    const result = await client.callTool({
      name: "run_replicate_model",
      arguments: { model: "someone/video", input: { prompt: "a cat" } },
    });
    expect(result.isError).toBeFalsy();
    expect(allText(result)).toContain("Output URL: https://replicate.delivery/out.mp4");

    const [options] = replicateStub.predictions.create.mock.calls[0];
    expect(options).toMatchObject({ model: "someone/video", input: { prompt: "a cat" } });
    // Not passed to the request: aborting it mid-flight would lose the id.
    expect(options).not.toHaveProperty("signal");
    // Prefer: wait is capped by the 50 s budget, not the 60 s prefer_wait default.
    expect(options.wait).toBe(50);
    // return_as "url": the file is reported, not downloaded.
    expect(replicateStub.fetch).not.toHaveBeenCalled();
  });

  it("sends 'owner/name:version' as a version id", async () => {
    replicateStub.predictions.create.mockResolvedValueOnce(prediction({ status: "succeeded", output: "ok" }));
    await client.callTool({
      name: "run_replicate_model",
      arguments: { model: "someone/video:abc123", input: {}, prefer_wait: 5 },
    });
    const [options] = replicateStub.predictions.create.mock.calls[0];
    expect(options.version).toBe("abc123");
    expect(options).not.toHaveProperty("model");
    expect(options.wait).toBe(5);
  });

  it("hands back the id without cancelling when the budget runs out", async () => {
    CONFIG.maxWaitMs = 3_000;
    replicateStub.predictions.create.mockResolvedValueOnce(prediction({ status: "starting" }));
    pollStub.mockResolvedValueOnce({ prediction: prediction({ status: "processing" }), done: false });

    const result = await client.callTool({
      name: "run_replicate_model",
      arguments: { model: "someone/video", input: {} },
    });

    expect(result.isError).toBeFalsy();
    const text = allText(result);
    expect(text).toContain("p1");
    expect(text).toContain('"processing"');
    expect(text).toContain("get_prediction");
    expect(text).toContain("not canceled");
    expect(text).toContain("REPLICATE_MAX_WAIT_SECONDS");
    expect(replicateStub.predictions.cancel).not.toHaveBeenCalled();

    expect(replicateStub.predictions.create.mock.calls[0][0].wait).toBe(3);
    const [, pollOptions] = pollStub.mock.calls[0];
    expect(pollOptions.signal).toBeInstanceOf(AbortSignal);
    expect(pollOptions.timeoutMs).toBeGreaterThanOrEqual(0);
    expect(pollOptions.timeoutMs).toBeLessThanOrEqual(3_000);
  });

  it("with no limit (0) keeps the full prefer_wait and polls without a deadline", async () => {
    CONFIG.maxWaitMs = Infinity;
    replicateStub.predictions.create.mockResolvedValueOnce(prediction({ status: "succeeded", output: "x" }));
    await client.callTool({ name: "run_replicate_model", arguments: { model: "someone/video", input: {} } });
    expect(replicateStub.predictions.create.mock.calls[0][0].wait).toBe(60);
    expect(pollStub.mock.calls[0][1].timeoutMs).toBe(Infinity);
  });

  it.each([
    ["failed", "Error: CUDA out of memory"],
    ["canceled", "canceled"],
    ["aborted", "aborted"],
  ])("reports a %s prediction as a tool error", async (status, expected) => {
    replicateStub.predictions.create.mockResolvedValueOnce(
      prediction({ status, error: status === "failed" ? "CUDA out of memory" : null })
    );
    const result = await client.callTool({
      name: "run_replicate_model",
      arguments: { model: "someone/video", input: {} },
    });
    expect(result.isError).toBe(true);
    expect(allText(result)).toContain(expected);
    expect(allText(result)).toContain("p1");
  });

  it("an aborted request surfaces as a cancelled tool error", async () => {
    replicateStub.predictions.create.mockResolvedValueOnce(prediction({ status: "starting" }));
    pollStub.mockRejectedValueOnce(
      Object.assign(new Error("The operation was aborted"), { name: "AbortError" })
    );
    const result = await client.callTool({
      name: "run_replicate_model",
      arguments: { model: "someone/video", input: {} },
    });
    expect(result.isError).toBe(true);
    expect(allText(result)).toContain("cancelled");
  });
});

describe("start_prediction", () => {
  it("is listed with an output schema", async () => {
    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === "start_prediction");
    expect(tool?.outputSchema).toBeDefined();
    expect((tool?.inputSchema as { required?: string[] }).required?.sort()).toEqual(["input", "model"]);
  });

  it("creates the prediction without waiting and returns its id", async () => {
    replicateStub.predictions.create.mockResolvedValueOnce(prediction({ id: "abc", status: "starting" }));
    const result = await client.callTool({
      name: "start_prediction",
      arguments: { model: "someone/video", input: { prompt: "waves" } },
    });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toEqual({
      id: "abc",
      status: "starting",
      model: "someone/video",
      created_at: "2026-12-11T10:00:00.000Z",
    });
    expect(allText(result)).toContain('get_prediction with predictionId "abc"');
    expect(allText(result)).toContain("cold start");

    const [options] = replicateStub.predictions.create.mock.calls[0];
    expect(options).toMatchObject({ model: "someone/video", input: { prompt: "waves" } });
    expect(options).not.toHaveProperty("wait");
    expect(options).not.toHaveProperty("signal");
    expect(pollStub).not.toHaveBeenCalled();
  });

  it.each(["start_prediction", "run_replicate_model"])(
    "%s honours REPLICATE_MODEL_ALLOWLIST without calling Replicate",
    async (name) => {
      CONFIG.modelAllowlistConfigured = true;
      CONFIG.modelAllowlist = ["allowed/model"];
      const result = await client.callTool({
        name,
        arguments: { model: "someone/video:v1", input: {} },
      });
      expect(result.isError).toBe(true);
      expect(allText(result)).toContain(
        "Model 'someone/video' is not in REPLICATE_MODEL_ALLOWLIST. Allowed: allowed/model"
      );
      expect(replicateStub.predictions.create).not.toHaveBeenCalled();
    }
  );

  it("passes a Replicate error through with its fix hint", async () => {
    replicateStub.predictions.create.mockRejectedValueOnce(
      Object.assign(new Error("Request failed with status 422"), { name: "ApiError", response: { status: 422 } })
    );
    const result = await client.callTool({
      name: "start_prediction",
      arguments: { model: "someone/video", input: {} },
    });
    expect(result.isError).toBe(true);
    expect(allText(result)).toContain("get_model_schema");
  });
});

describe("get_prediction", () => {
  const get = async (fields: Record<string, unknown>) => {
    replicateStub.predictions.get.mockResolvedValueOnce(prediction(fields));
    const result = await client.callTool({ name: "get_prediction", arguments: { predictionId: "p1" } });
    expect(result.isError).toBeFalsy();
    const [json, summary] = texts(result);
    // The raw prediction is still there, unchanged.
    expect(JSON.parse(json).id).toBe("p1");
    return summary;
  };

  it("lists each output file on its own line with timing", async () => {
    const summary = await get({
      status: "succeeded",
      output: ["https://replicate.delivery/a.mp4", "https://replicate.delivery/b.wav"],
      completed_at: "2026-12-11T10:03:00.000Z",
      metrics: { predict_time: 170.43, total_time: 180 },
    });
    const lines = summary.split("\n");
    expect(lines[0]).toBe("Prediction p1 (someone/video): succeeded");
    expect(lines).toContain("Output URL: https://replicate.delivery/a.mp4");
    expect(lines).toContain("Output URL: https://replicate.delivery/b.wav");
    expect(summary).toContain("predict time 170.4s");
    expect(summary).toContain("total time 180s");
    expect(summary).toContain("expire");
  });

  it("passes the request's abort signal to Replicate", async () => {
    await get({ status: "processing" });
    expect(replicateStub.predictions.get.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
  });

  it("joins streamed text output", async () => {
    const summary = await get({ status: "succeeded", output: ["Hel", "lo", "!"] });
    expect(summary).toContain("Output:\nHello!");
  });

  it.each([
    ["starting", "cold start"],
    ["processing", "get_prediction again"],
  ])("says what to do while %s", async (status, expected) => {
    const summary = await get({ status });
    expect(summary).toContain(expected);
    expect(summary).toMatch(/running for \d+s/);
  });

  it("shows the error of a failed prediction", async () => {
    expect(await get({ status: "failed", error: "NSFW content detected" })).toContain(
      "Error: NSFW content detected"
    );
  });

  it.each(["canceled", "aborted"])("says a %s prediction has no output", async (status) => {
    const summary = await get({ status });
    expect(summary).toContain(status);
    expect(summary).toContain("no output");
  });

  it("explains that the output was removed after an hour", async () => {
    const summary = await get({ status: "succeeded", output: null, data_removed: true });
    expect(summary).toContain("no longer available");
    expect(summary).not.toContain("Output URL");
  });
});

describe("summarizePrediction", () => {
  it("does not inline data: URIs into the summary", () => {
    const text = summarizePrediction(
      prediction({ status: "succeeded", output: "data:image/png;base64,AAAA" }) as never
    );
    expect(text).toContain("inline data URI");
    expect(text).not.toContain("base64,AAAA");
  });

  it("says when a succeeded prediction has no output", () => {
    expect(summarizePrediction(prediction({ status: "succeeded", output: null }) as never)).toContain(
      "returned no output"
    );
  });
});
