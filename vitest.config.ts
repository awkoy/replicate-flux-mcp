import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    globals: false,
    // The server module exits without a token; tests never call Replicate
    // (the client is mocked or the token is a dummy).
    env: { REPLICATE_API_TOKEN: "test-dummy-token" },
  },
});
