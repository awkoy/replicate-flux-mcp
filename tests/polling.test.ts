import { afterEach, describe, expect, it, vi } from "vitest";

// The real pollForCompletion against a stubbed Replicate client.
const predictions = { get: vi.fn(), cancel: vi.fn() };
vi.mock("replicate", () => ({
  default: class {
    predictions = predictions;
  },
}));

const { pollForCompletion } = await import("../src/services/replicate.js");
const { CONFIG } = await import("../src/config/index.js");
CONFIG.pollingAttempts = 3;
CONFIG.pollingInterval = 5;

const pred = (status: string) => ({ id: "p1", status }) as never;

afterEach(() => vi.resetAllMocks());

describe("pollForCompletion", () => {
  it("returns immediately when the prediction is already terminal", async () => {
    const result = await pollForCompletion(pred("succeeded"));
    expect(result).toEqual({ prediction: pred("succeeded"), done: true });
    expect(predictions.get).not.toHaveBeenCalled();
  });

  it.each(["failed", "canceled", "aborted"])("treats %s as terminal", async (status) => {
    predictions.get.mockResolvedValueOnce(pred(status));
    const result = await pollForCompletion(pred("starting"));
    expect(result.done).toBe(true);
    expect(result.prediction.status).toBe(status);
    expect(predictions.get).toHaveBeenCalledTimes(1);
  });

  it("on timeout returns the latest prediction with done=false", async () => {
    predictions.get.mockResolvedValue(pred("processing"));
    const result = await pollForCompletion(pred("starting"));
    expect(result).toEqual({ prediction: pred("processing"), done: false });
    expect(predictions.get).toHaveBeenCalledTimes(3);
  });

  it("stops polling and cancels the prediction when the signal aborts", async () => {
    CONFIG.pollingInterval = 10_000;
    try {
      predictions.cancel.mockResolvedValue(pred("canceled"));
      const controller = new AbortController();
      const polling = pollForCompletion(pred("starting"), { signal: controller.signal });
      controller.abort();
      await expect(polling).rejects.toMatchObject({ name: "AbortError" });
      expect(predictions.get).not.toHaveBeenCalled();
      expect(predictions.cancel).toHaveBeenCalledWith("p1");
    } finally {
      CONFIG.pollingInterval = 5;
    }
  });

  it("still throws AbortError if cancelling on Replicate fails", async () => {
    predictions.cancel.mockRejectedValue(new Error("network"));
    const controller = new AbortController();
    controller.abort();
    await expect(
      pollForCompletion(pred("starting"), { signal: controller.signal })
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});
