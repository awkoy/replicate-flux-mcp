import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { assertBuilt, BIN } from "./helpers.js";

// The built binary over real stdio with a dummy token: a 2025-era client
// (initialize) and a 2026-07-28 client (per-request envelope) on the same
// server. Nothing here reaches Replicate.

const MODERN_META = {
  "io.modelcontextprotocol/protocolVersion": "2026-07-28",
  "io.modelcontextprotocol/clientInfo": { name: "test", version: "0.0.0" },
  "io.modelcontextprotocol/clientCapabilities": {},
};

type Rpc = { id?: number; result?: Record<string, unknown>; error?: { code: number; message: string } };

function startServer() {
  const child = spawn(process.execPath, [BIN], {
    env: { PATH: process.env.PATH, REPLICATE_API_TOKEN: "test-dummy-token" },
  }) as ChildProcessWithoutNullStreams;
  const waiting = new Map<number, (msg: Rpc) => void>();
  let buffer = "";
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
    buffer += chunk;
    for (let nl = buffer.indexOf("\n"); nl >= 0; nl = buffer.indexOf("\n")) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line) continue;
      const msg = JSON.parse(line) as Rpc;
      if (msg.id !== undefined) waiting.get(msg.id)?.(msg);
    }
  });
  let nextId = 1;
  const send = (message: Record<string, unknown>) =>
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
  const request = (method: string, params: Record<string, unknown> = {}) =>
    new Promise<Rpc>((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => reject(new Error(`${method}: no reply in 10s`)), 10_000);
      waiting.set(id, (msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
      send({ id, method, params });
    });
  return { child, send, request };
}

let server: ReturnType<typeof startServer> | undefined;

beforeAll(assertBuilt);
afterEach(() => {
  server?.child.kill();
  server = undefined;
});

describe("stdio", () => {
  it("serves a 2025-era client", async () => {
    server = startServer();
    const init = await server.request("initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "test", version: "0.0.0" },
    });
    expect(init.result?.protocolVersion).toBe("2025-11-25");
    expect(init.result?.serverInfo).toMatchObject({ name: "replicate-flux-mcp" });
    expect(init.result?.capabilities).not.toHaveProperty("logging");
    server.send({ method: "notifications/initialized" });

    const list = await server.request("tools/list");
    expect((list.result?.tools as unknown[]).length).toBeGreaterThanOrEqual(10);
  });

  it("serves a 2026-07-28 client with cache hints on tools/list", async () => {
    server = startServer();
    const list = await server.request("tools/list", { _meta: MODERN_META });
    expect(list.error).toBeUndefined();
    expect((list.result?.tools as unknown[]).length).toBeGreaterThanOrEqual(10);
    expect(list.result).toMatchObject({ ttlMs: 300_000, cacheScope: "private" });
  });
});
