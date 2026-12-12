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

// run_replicate_model now creates and polls the prediction itself
// (src/services/runPrediction.ts, covered by longRuns / runPredictionLive /
// integration tests). Here that step is replaced by the `run` stub, so these
// tests keep checking what reaches it: the model reference and the input.
vi.mock("../src/services/runPrediction.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/services/runPrediction.js")>()),
  runPrediction: async (
    ref: string,
    input: unknown,
    { signal }: { signal?: AbortSignal } = {}
  ) => ({
    prediction: { id: "p-test", status: "succeeded" },
    done: true,
    output: await replicateStub.run(ref, { input, signal }),
    waitedSeconds: 0,
  }),
}));

const { createServer } = await import("../src/server/index.js");
const { clearModelRefCache, resolveModelRef, MODEL_REF_TTL_MS } = await import("../src/utils/modelRef.js");
const { CONFIG } = await import("../src/config/index.js");

const text = (result: { content: unknown }) =>
  (result.content as { type: string; text?: string }[])
    .filter((c) => c.type === "text")
    .map((c) => c.text)
    .join("\n");

const model = (fields: Record<string, unknown>) => ({
  owner: "someone",
  name: "thing",
  visibility: "public",
  ...fields,
});

const apiError = (status: number) =>
  Object.assign(new Error(`Request failed with status ${status}`), {
    name: "ApiError",
    response: { status },
  });

let client: Client;

beforeEach(async () => {
  clearModelRefCache();
  replicateStub.run.mockResolvedValue("ok");
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createServer().connect(serverSide);
  client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(clientSide);
});

afterEach(async () => {
  await client.close();
  vi.resetAllMocks();
});

const run = (modelRef: string) =>
  client.callTool({ name: "run_replicate_model", arguments: { model: modelRef, input: { prompt: "x" } } });

describe("run_replicate_model version resolution", () => {
  it("pins the latest version of a community model and says so", async () => {
    replicateStub.models.get.mockResolvedValueOnce(
      model({ is_official: false, latest_version: { id: "abc123" } })
    );
    const result = await run("someone/thing");
    expect(result.isError).toBeFalsy();
    expect(replicateStub.models.get.mock.calls[0].slice(0, 2)).toEqual(["someone", "thing"]);
    expect(replicateStub.run.mock.calls[0][0]).toBe("someone/thing:abc123");
    expect(text(result)).toContain("Version: abc123");
    expect(text(result)).toContain("ok");
  });

  it("runs an official model by name without a version", async () => {
    replicateStub.models.get.mockResolvedValueOnce(
      model({ is_official: true, latest_version: { id: "v9" } })
    );
    const result = await run("black-forest-labs/flux-schnell");
    expect(replicateStub.run.mock.calls[0][0]).toBe("black-forest-labs/flux-schnell");
    expect(text(result)).not.toContain("Version:");
  });

  it("leaves an explicit version untouched and does not look the model up", async () => {
    const result = await run("someone/thing:explicit");
    expect(replicateStub.models.get).not.toHaveBeenCalled();
    expect(replicateStub.run.mock.calls[0][0]).toBe("someone/thing:explicit");
    expect(text(result)).not.toContain("Version:");
  });

  it("errors with a Fix hint when a community model has no latest_version, without running", async () => {
    replicateStub.models.get.mockResolvedValueOnce(model({ is_official: false, latest_version: null }));
    const result = await run("someone/empty");
    expect(result.isError).toBe(true);
    expect(text(result)).toMatch(/^Error: .*no published version/);
    expect(text(result)).toContain("\nFix: ");
    expect(text(result)).toContain("someone/empty:<version_id>");
    expect(replicateStub.run).not.toHaveBeenCalled();
  });

  it("without is_official in the response, pins latest_version when there is one", async () => {
    replicateStub.models.get.mockResolvedValueOnce(model({ latest_version: { id: "v2" } }));
    await run("someone/thing");
    expect(replicateStub.run.mock.calls[0][0]).toBe("someone/thing:v2");
  });

  it("without is_official or latest_version, runs by name as before", async () => {
    replicateStub.models.get.mockResolvedValueOnce(model({ latest_version: null }));
    await run("someone/thing");
    expect(replicateStub.run.mock.calls[0][0]).toBe("someone/thing");
  });

  it("caches the lookup per model", async () => {
    replicateStub.models.get.mockResolvedValue(model({ is_official: false, latest_version: { id: "v1" } }));
    await run("someone/thing");
    await run("someone/thing");
    await run("someone/other");
    expect(replicateStub.models.get).toHaveBeenCalledTimes(2);
    expect(replicateStub.run.mock.calls.map((c) => c[0])).toEqual([
      "someone/thing:v1",
      "someone/thing:v1",
      "someone/other:v1",
    ]);
  });

  it("does not cache a failed lookup, and does not run when the lookup fails", async () => {
    replicateStub.models.get.mockRejectedValueOnce(apiError(404));
    const failed = await run("someone/thing");
    expect(failed.isError).toBe(true);
    expect(text(failed)).toContain("Fix: ");
    expect(replicateStub.run).not.toHaveBeenCalled();

    replicateStub.models.get.mockResolvedValueOnce(model({ is_official: false, latest_version: { id: "v3" } }));
    await run("someone/thing");
    expect(replicateStub.models.get).toHaveBeenCalledTimes(2);
    expect(replicateStub.run.mock.calls[0][0]).toBe("someone/thing:v3");
  });

  it("creates at most one prediction when the run itself fails", async () => {
    replicateStub.models.get.mockResolvedValueOnce(model({ is_official: false, latest_version: { id: "v1" } }));
    replicateStub.run.mockRejectedValueOnce(apiError(422));
    const result = await run("someone/thing");
    expect(result.isError).toBe(true);
    expect(replicateStub.run).toHaveBeenCalledTimes(1);
  });

  it("checks REPLICATE_MODEL_ALLOWLIST by owner/name before any request", async () => {
    const saved = { configured: CONFIG.modelAllowlistConfigured, list: CONFIG.modelAllowlist };
    CONFIG.modelAllowlistConfigured = true;
    CONFIG.modelAllowlist = ["someone/allowed"];
    try {
      const refused = await run("someone/thing");
      expect(refused.isError).toBe(true);
      expect(text(refused)).toContain("not in REPLICATE_MODEL_ALLOWLIST");
      expect(replicateStub.models.get).not.toHaveBeenCalled();
      expect(replicateStub.run).not.toHaveBeenCalled();

      replicateStub.models.get.mockResolvedValueOnce(model({ is_official: false, latest_version: { id: "v1" } }));
      await run("someone/allowed");
      expect(replicateStub.run.mock.calls[0][0]).toBe("someone/allowed:v1");
    } finally {
      CONFIG.modelAllowlistConfigured = saved.configured;
      CONFIG.modelAllowlist = saved.list;
    }
  });
});

describe("resolveModelRef", () => {
  const deferred = <T>() => {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((r) => (resolve = r));
    return { promise, resolve };
  };

  it("rejects dot-segment references without any request", async () => {
    const result = await resolveModelRef("owner/..");
    expect(result).toHaveProperty("error.isError", true);
    expect(JSON.stringify(result)).toContain("Fix: ");
    expect(replicateStub.models.get).not.toHaveBeenCalled();
  });

  it("the tool call's signal reaches models.get through the shared request", async () => {
    replicateStub.models.get.mockResolvedValueOnce(model({ is_official: false, latest_version: { id: "v1" } }));
    await run("someone/thing");
    const { signal } = replicateStub.models.get.mock.calls[0][2];
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(signal.aborted).toBe(false);
  });

  it("cancelling the only waiting call aborts the shared models.get request", async () => {
    const pending = deferred<unknown>();
    replicateStub.models.get.mockReturnValueOnce(pending.promise);
    const caller = new AbortController();
    const result = resolveModelRef("someone/thing", caller.signal);
    await vi.waitFor(() => expect(replicateStub.models.get).toHaveBeenCalledTimes(1));
    caller.abort();
    await expect(result).rejects.toMatchObject({ name: "AbortError" });
    expect(replicateStub.models.get.mock.calls[0][2].signal.aborted).toBe(true);
  });

  it("one caller cancelling does not fail another waiting on the same lookup", async () => {
    const pending = deferred<unknown>();
    replicateStub.models.get.mockReturnValueOnce(pending.promise);
    const first = new AbortController();
    const second = new AbortController();
    const a = resolveModelRef("someone/thing", first.signal);
    const b = resolveModelRef("someone/thing", second.signal);
    await vi.waitFor(() => expect(replicateStub.models.get).toHaveBeenCalledTimes(1));

    first.abort();
    await expect(a).rejects.toMatchObject({ name: "AbortError" });
    expect(replicateStub.models.get.mock.calls[0][2].signal.aborted).toBe(false);

    pending.resolve(model({ is_official: false, latest_version: { id: "v7" } }));
    await expect(b).resolves.toEqual({ ref: "someone/thing:v7", autoVersion: "v7" });
    expect(replicateStub.models.get).toHaveBeenCalledTimes(1);
  });

  it("a caller without a signal keeps the shared request alive", async () => {
    const pending = deferred<unknown>();
    replicateStub.models.get.mockReturnValueOnce(pending.promise);
    const cancelled = new AbortController();
    const withoutSignal = resolveModelRef("someone/thing");
    const a = resolveModelRef("someone/thing", cancelled.signal);
    await vi.waitFor(() => expect(replicateStub.models.get).toHaveBeenCalledTimes(1));
    cancelled.abort();
    await expect(a).rejects.toMatchObject({ name: "AbortError" });
    expect(replicateStub.models.get.mock.calls[0][2].signal.aborted).toBe(false);
    pending.resolve(model({ is_official: true }));
    await expect(withoutSignal).resolves.toEqual({ ref: "someone/thing" });
  });

  it("an already-cancelled call makes no request", async () => {
    const caller = new AbortController();
    caller.abort();
    await expect(resolveModelRef("someone/thing", caller.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(replicateStub.models.get).not.toHaveBeenCalled();
  });

  it("looks the model up again once the cached entry expires", async () => {
    let now = 1_000_000;
    const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
    try {
      replicateStub.models.get
        .mockResolvedValueOnce(model({ is_official: false, latest_version: { id: "old" } }))
        .mockResolvedValueOnce(model({ is_official: false, latest_version: { id: "new" } }));

      expect(await resolveModelRef("someone/thing")).toMatchObject({ autoVersion: "old" });
      now += MODEL_REF_TTL_MS - 1;
      expect(await resolveModelRef("someone/thing")).toMatchObject({ autoVersion: "old" });
      expect(replicateStub.models.get).toHaveBeenCalledTimes(1);

      now += 1;
      expect(await resolveModelRef("someone/thing")).toMatchObject({ autoVersion: "new" });
      expect(replicateStub.models.get).toHaveBeenCalledTimes(2);
    } finally {
      clock.mockRestore();
    }
  });
});

describe("get_model_schema official flag", () => {
  it("reports whether the model is official when the API says", async () => {
    replicateStub.models.get.mockResolvedValueOnce(
      model({ is_official: false, latest_version: { id: "v1", openapi_schema: {} } })
    );
    const result = await client.callTool({ name: "get_model_schema", arguments: { model: "someone/thing" } });
    expect(text(result)).toContain("Official model: no");
  });

  it("omits the line when the field is absent", async () => {
    replicateStub.models.get.mockResolvedValueOnce(model({ latest_version: { id: "v1", openapi_schema: {} } }));
    const result = await client.callTool({ name: "get_model_schema", arguments: { model: "someone/thing" } });
    expect(text(result)).not.toContain("Official model");
  });
});
