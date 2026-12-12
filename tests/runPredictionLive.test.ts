import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The real replicate client, the real pollForCompletion and runPrediction,
 * with only fetch faked: what goes over the wire when a client cancels, a
 * poll fails or the time budget runs out.
 */

type Call = { method: string; path: string };
let calls: Call[] = [];
type Handler = (method: string, path: string, init: RequestInit) => Promise<Response>;
let handler: Handler;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** Like real fetch: rejects with AbortError when init.signal aborts. */
const fakeFetch = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
  const url = new URL(String(input instanceof Request ? input.url : input));
  const method = init.method ?? "GET";
  calls.push({ method, path: url.pathname });
  const signal = init.signal;
  if (signal?.aborted) throw signal.reason ?? new DOMException("aborted", "AbortError");
  const response = handler(method, url.pathname, init);
  if (!signal) return response;
  return new Promise<Response>((resolve, reject) => {
    signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
    response.then(resolve, reject);
  });
});
vi.stubGlobal("fetch", fakeFetch);

const { runPrediction, createPrediction, unfinishedRunResult } = await import("../src/services/runPrediction.js");
const { registerStartPredictionTool } = await import("../src/tools/startPrediction.js");
const { registerGetPredictionTool } = await import("../src/tools/getPrediction.js");
const { CONFIG } = await import("../src/config/index.js");

const pred = (status: string, extra: Record<string, unknown> = {}) => ({
  id: "p9",
  model: "o/n",
  status,
  created_at: "2026-12-11T10:00:00.000Z",
  data_removed: false,
  ...extra,
});

const posts = (suffix: string) => calls.filter((c) => c.method === "POST" && c.path.endsWith(suffix));

beforeEach(() => {
  calls = [];
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  fakeFetch.mockClear();
});

describe("cancelling during create (Prefer: wait)", () => {
  it("lets create finish, then cancels the prediction it made", async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    handler = async (method, path) => {
      if (method === "POST" && path === "/v1/models/o/n/predictions") {
        await held;
        return json(pred("starting"));
      }
      if (method === "POST" && path === "/v1/predictions/p9/cancel") return json(pred("canceled"));
      return json(pred("processing"));
    };
    const controller = new AbortController();
    const run = runPrediction("o/n", {}, { signal: controller.signal, preferWait: 60 });
    const settled = run.catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(10);
    controller.abort();
    release();
    const error = await settled;

    expect(error).toMatchObject({ name: "AbortError" });
    expect(posts("/predictions/p9/cancel")).toHaveLength(1);
    expect(posts("/models/o/n/predictions")).toHaveLength(1);
  });

  it("start_prediction creates nothing when the request is already cancelled", async () => {
    handler = async (method, path) =>
      path.endsWith("/cancel") ? json(pred("canceled")) : json(pred("starting"));
    const controller = new AbortController();
    controller.abort();
    const result = await registerStartPredictionTool(
      { model: "o/n", input: {} },
      { mcpReq: { signal: controller.signal } } as never
    );
    // The model lookup that now precedes create sees the cancelled request
    // first, so no prediction is made (and none has to be cancelled).
    expect(result.isError).toBe(true);
    expect(posts("/predictions")).toHaveLength(0);
    expect(calls).toHaveLength(0);
  });

  it("createPrediction never hands the abort signal to fetch", async () => {
    handler = async () => json(pred("starting"));
    await createPrediction("o/n", {}, { signal: new AbortController().signal });
    expect(fakeFetch.mock.calls[0][1]?.signal).toBeUndefined();
  });
});

describe("after create", () => {
  it("keeps the id when polling fails, and says not to start again", async () => {
    handler = async (method) => {
      if (method === "POST") return json(pred("starting"));
      throw new TypeError("fetch failed");
    };
    const run = runPrediction("o/n", {}, { preferWait: 1, maxWaitMs: 60_000 });
    await vi.advanceTimersByTimeAsync(120_000);
    const outcome = await run;

    expect(outcome.done).toBe(false);
    expect(outcome.prediction.id).toBe("p9");
    expect(outcome.pollError).toContain("fetch failed");
    expect(posts("/cancel")).toHaveLength(0);
    const result = unfinishedRunResult(outcome)!;
    expect(result.isError).toBeFalsy();
    const text = (result.content as { text: string }[])[0].text;
    expect(text).toContain('get_prediction with predictionId "p9"');
    expect(text).toContain("do not run the model again");
  });

  it("polls the real poller until the budget is spent, without cancelling", async () => {
    handler = async (method) => json(pred(method === "POST" ? "starting" : "processing"));
    const run = runPrediction("o/n", {}, { preferWait: 60, maxWaitMs: 10_000 });
    await vi.advanceTimersByTimeAsync(10_500);
    const outcome = await run;

    expect(outcome.done).toBe(false);
    expect(outcome.prediction.status).toBe("processing");
    const gets = calls.filter((c) => c.method === "GET");
    expect(gets.length).toBeGreaterThanOrEqual(4);
    expect(gets.length).toBeLessThanOrEqual(6);
    expect(posts("/cancel")).toHaveLength(0);
  });

  it("returns FileOutputs once the real poller sees success", async () => {
    let polls = 0;
    handler = async (method) =>
      method === "POST"
        ? json(pred("starting"))
        : json(++polls < 2 ? pred("processing") : pred("succeeded", { output: ["https://replicate.delivery/a.mp4"] }));
    const run = runPrediction("o/n", {}, { preferWait: 1, maxWaitMs: 30_000 });
    await vi.advanceTimersByTimeAsync(5_000);
    const outcome = await run;
    expect(outcome.done).toBe(true);
    const [file] = outcome.output as { url(): URL }[];
    expect(String(file.url())).toBe("https://replicate.delivery/a.mp4");
  });

  it("treats 'successful' as finished", async () => {
    handler = async (method) =>
      json(method === "POST" ? pred("starting") : pred("successful", { output: "done" }));
    const run = runPrediction("o/n", {}, { preferWait: 1, maxWaitMs: 30_000 });
    await vi.advanceTimersByTimeAsync(3_000);
    const outcome = await run;
    expect(outcome.done).toBe(true);
    expect(outcome.output).toBe("done");
  });
});

describe("network errors and retries", () => {
  it("does not resend a create POST after a network error (no duplicate prediction)", async () => {
    handler = async (method) => {
      if (method === "POST") throw new TypeError("socket hang up");
      return json(pred("processing"));
    };
    const run = runPrediction("o/n", {}, { preferWait: 1, maxWaitMs: 5_000 }).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(60_000);
    const error = await run;
    expect(String(error)).toContain("socket hang up");
    expect(posts("/models/o/n/predictions")).toHaveLength(1);
  });

  it("still retries a create that got 429 (nothing was created)", async () => {
    let n = 0;
    handler = async (method) =>
      method === "POST" && n++ === 0 ? json({ detail: "slow down" }, 429) : json(pred("succeeded", { output: "x" }));
    const run = runPrediction("o/n", {}, { preferWait: 1, maxWaitMs: 5_000 });
    await vi.advanceTimersByTimeAsync(5_000);
    expect((await run).done).toBe(true);
    expect(posts("/models/o/n/predictions")).toHaveLength(2);
  });

  it("still retries GET after a network error", async () => {
    let n = 0;
    handler = async () => {
      if (n++ === 0) throw new TypeError("fetch failed");
      return json(pred("processing"));
    };
    const result = registerGetPredictionTool({ predictionId: "p9" });
    await vi.advanceTimersByTimeAsync(5_000);
    expect((await result).isError).toBeFalsy();
    expect(calls.filter((c) => c.method === "GET")).toHaveLength(2);
  });
});

describe("get_prediction saves finished output once", () => {
  it("writes the files on the first call only", async () => {
    vi.useRealTimers();
    const { mkdtemp, readdir, rm } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const dir = await mkdtemp(join(tmpdir(), "getpred-"));
    CONFIG.outputDir = dir;
    try {
      handler = async (_method, path) =>
        path.startsWith("/v1/")
          ? json(pred("succeeded", { id: "save1", output: ["https://replicate.delivery/a.mp4"] }))
          : new Response("mp4", { headers: { "content-type": "video/mp4" } });
      const first = await registerGetPredictionTool({ predictionId: "save1" });
      const second = await registerGetPredictionTool({ predictionId: "save1" });
      const text = (r: typeof first) => (r.content as { text: string }[]).map((c) => c.text).join("\n");

      // The raw JSON stays the first content item, as on main.
      expect(JSON.parse((first.content as { text: string }[])[0].text).id).toBe("save1");
      expect(text(first)).toContain("Saved to:");
      expect(text(second)).toContain("Saved to:");
      expect(await readdir(dir)).toHaveLength(1);
      expect(calls.filter((c) => c.path === "/a.mp4")).toHaveLength(1);
    } finally {
      CONFIG.outputDir = undefined;
      await rm(dir, { recursive: true, force: true });
    }
  });
});
