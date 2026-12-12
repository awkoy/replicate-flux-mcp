import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("default model ids from the environment", () => {
  it("treats empty or blank values as unset", async () => {
    vi.stubEnv("REPLICATE_IMAGE_MODEL_ID", "");
    vi.stubEnv("REPLICATE_SVG_MODEL_ID", "   ");
    const { CONFIG } = await import("../src/config/index.js");
    expect(CONFIG.imageModelId).toBe("black-forest-labs/flux-schnell");
    expect(CONFIG.svgModelId).toBe("recraft-ai/recraft-v3-svg");
  });

  it("uses a set value, trimmed", async () => {
    vi.stubEnv("REPLICATE_IMAGE_MODEL_ID", " black-forest-labs/flux-dev ");
    const { CONFIG } = await import("../src/config/index.js");
    expect(CONFIG.imageModelId).toBe("black-forest-labs/flux-dev");
  });
});
