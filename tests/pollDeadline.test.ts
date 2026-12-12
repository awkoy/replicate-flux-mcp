import { afterEach, describe, expect, it, vi } from "vitest";

// The real pollForCompletion with a time budget, against a stubbed client.
const predictions = { get: vi.fn(), cancel: vi.fn() };
vi.mock("replicate", () => ({
  default: class {
    predictions = predictions;
  },
}));

const { pollForCompletion } = await import("../src/services/replicate.js");
const { CONFIG } = await import("../src/config/index.js");
CONFIG.pollingAttempts = 2;
CONFIG.pollingInterval = 20;

const pred = (status: string) => ({ id: "p1", status }) as never;

afterEach(() => vi.resetAllMocks());

describe("pollForCompletion with timeoutMs", () => {
  it("polls past pollingAttempts until the time is up, then gives up without cancelling", async () => {
    predictions.get.mockResolvedValue(pred("processing"));
    const started = Date.now();
    const result = await pollForCompletion(pred("starting"), { timeoutMs: 150 });
    const elapsed = Date.now() - started;

    expect(result).toEqual({ prediction: pred("processing"), done: false });
    expect(predictions.get.mock.calls.length).toBeGreaterThan(CONFIG.pollingAttempts);
    expect(elapsed).toBeGreaterThanOrEqual(140);
    expect(elapsed).toBeLessThan(1_000);
    expect(predictions.cancel).not.toHaveBeenCalled();
  });

  it("returns as soon as the prediction finishes", async () => {
    predictions.get.mockResolvedValueOnce(pred("processing")).mockResolvedValueOnce(pred("succeeded"));
    const result = await pollForCompletion(pred("starting"), { timeoutMs: 10_000 });
    expect(result).toEqual({ prediction: pred("succeeded"), done: true });
    expect(predictions.get).toHaveBeenCalledTimes(2);
  });

  it("with no time left does not poll at all", async () => {
    const result = await pollForCompletion(pred("starting"), { timeoutMs: 0 });
    expect(result).toEqual({ prediction: pred("starting"), done: false });
    expect(predictions.get).not.toHaveBeenCalled();
  });

  it("does not sleep past the deadline", async () => {
    CONFIG.pollingInterval = 10_000;
    try {
      predictions.get.mockResolvedValue(pred("processing"));
      const started = Date.now();
      await pollForCompletion(pred("starting"), { timeoutMs: 50 });
      expect(Date.now() - started).toBeLessThan(1_000);
    } finally {
      CONFIG.pollingInterval = 20;
    }
  });

  it("still cancels the prediction when the client aborts", async () => {
    predictions.cancel.mockResolvedValue(pred("canceled"));
    const controller = new AbortController();
    controller.abort();
    await expect(
      pollForCompletion(pred("starting"), { signal: controller.signal, timeoutMs: 1_000 })
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(predictions.cancel).toHaveBeenCalledWith("p1");
  });
});
