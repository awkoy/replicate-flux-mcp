import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import Replicate from "replicate";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";

// No network: every Replicate call the tools make goes to this stub.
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

const { createServer } = await import("../src/server/index.js");
const { CONFIG, resolveInputMaxBytes } = await import("../src/config/index.js");
const { prepareInput, LocalFileError } = await import("../src/utils/localFiles.js");
const { clearEditSchemaCache } = await import("../src/tools/editImage.js");

const BYTES = "local-image-bytes";

type Content = { type: string; text?: string };
const text = (result: { content: unknown }) =>
  (result.content as Content[]).filter((c) => c.type === "text").map((c) => c.text).join("\n");

let base: string; // temp root: holds the sandbox and a file outside it
let dir: string; // the sandbox (REPLICATE_INPUT_DIR)
let outside: string;
let client: Client;
const saved = { inputDir: CONFIG.inputDir, inputMaxBytes: CONFIG.inputMaxBytes };

beforeEach(async () => {
  base = resolve(await mkdtemp(join(tmpdir(), "replicate-in-")));
  dir = join(base, "sandbox");
  await mkdir(join(dir, "sub"), { recursive: true });
  await writeFile(join(dir, "cat.png"), BYTES);
  await writeFile(join(dir, "sub", "voice.wav"), "wav");
  outside = join(base, "secret.txt");
  await writeFile(outside, "do-not-send");
  CONFIG.inputDir = dir;
  CONFIG.inputMaxBytes = 1024;

  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createServer().connect(serverSide);
  client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(clientSide);
});

afterEach(async () => {
  await client.close();
  Object.assign(CONFIG, saved);
  await rm(base, { recursive: true, force: true });
  vi.clearAllMocks();
  clearEditSchemaCache();
});

async function expectFile(value: unknown, name: string, type: string, body: string) {
  expect(value).toBeInstanceOf(Blob);
  const file = value as File;
  expect(file.name).toBe(name);
  expect(file.type).toBe(type);
  expect(await file.text()).toBe(body);
}

describe("prepareInput", () => {
  it("is off by default: REPLICATE_INPUT_DIR unset refuses file:// with a Fix hint", async () => {
    CONFIG.inputDir = undefined;
    const error = await prepareInput({ image: "file://cat.png" }).catch((e) => e);
    expect(error).toBeInstanceOf(LocalFileError);
    expect(error.message).toContain("disabled");
    expect(error.fix).toContain("REPLICATE_INPUT_DIR");
  });

  it("is off when the variable is unset in the environment", () => {
    // CONFIG is built from process.env at import; the test env has no REPLICATE_INPUT_DIR.
    expect(process.env.REPLICATE_INPUT_DIR).toBeUndefined();
    expect(saved.inputDir).toBeUndefined();
  });

  it("leaves inputs without file:// alone, even when enabled", async () => {
    const input = {
      prompt: "/imagine a cat at ./home/../etc/passwd",
      path_like: "/etc/passwd",
      image: "https://example.com/a.png",
      data: "data:image/png;base64,AAAA",
      mention: "see file://cat.png in the middle",
      n: 3,
      flag: true,
      nothing: null,
      list: ["a", "/b"],
    };
    const out = await prepareInput(input);
    expect(out).toBe(input); // same object: nothing to replace
    CONFIG.inputDir = undefined; // and disabled changes nothing for plain values
    expect(await prepareInput(input)).toBe(input);
  });

  it("turns relative and absolute file:// values into Files, at any depth", async () => {
    const out = (await prepareInput({
      prompt: "make it blue",
      image: "file://cat.png",
      images: ["https://example.com/x.png", pathToFileURL(join(dir, "cat.png")).href],
      nested: { audio: "file://sub/voice.wav" },
    })) as Record<string, any>;
    expect(out.prompt).toBe("make it blue");
    await expectFile(out.image, "cat.png", "image/png", BYTES);
    expect(out.images[0]).toBe("https://example.com/x.png");
    await expectFile(out.images[1], "cat.png", "image/png", BYTES);
    await expectFile(out.nested.audio, "voice.wav", "audio/wav", "wav");
  });

  it("accepts a bare string (edit_image's image field)", async () => {
    await expectFile(await prepareInput("file://cat.png"), "cat.png", "image/png", BYTES);
  });

  it.each([
    ["relative ..", () => "file://../secret.txt"],
    ["nested ..", () => "file://sub/../../secret.txt"],
    ["absolute path outside", () => pathToFileURL(outside).href],
    ["absolute missing path outside", () => pathToFileURL(join(base, "nope.txt")).href],
  ])("refuses %s", async (_label, ref) => {
    const error = await prepareInput({ x: ref() }).catch((e) => e);
    expect(error).toBeInstanceOf(LocalFileError);
    expect(error.message).toContain("outside REPLICATE_INPUT_DIR");
    expect(error.fix).toContain(dir);
  });

  it("refuses a symlink that points out of the sandbox", async () => {
    await symlink(outside, join(dir, "link.txt"));
    await symlink(base, join(dir, "linkdir"));
    for (const ref of ["file://link.txt", "file://linkdir/secret.txt"]) {
      const error = await prepareInput({ x: ref }).catch((e) => e);
      expect(error, ref).toBeInstanceOf(LocalFileError);
      expect(error.message).toContain("outside REPLICATE_INPUT_DIR");
    }
  });

  it("follows a symlink that stays inside the sandbox", async () => {
    await symlink(join(dir, "cat.png"), join(dir, "alias.png"));
    await expectFile(await prepareInput("file://alias.png"), "cat.png", "image/png", BYTES);
  });

  it("works when REPLICATE_INPUT_DIR itself is a symlink", async () => {
    await symlink(dir, join(base, "via-link"));
    CONFIG.inputDir = join(base, "via-link");
    await expectFile(await prepareInput("file://cat.png"), "cat.png", "image/png", BYTES);
    const error = await prepareInput("file://../secret.txt").catch((e) => e);
    expect(error.message).toContain("outside REPLICATE_INPUT_DIR");
  });

  it("refuses directories, the sandbox itself, missing files and empty refs", async () => {
    const cases: [string, string][] = [
      ["file://sub", "not a regular file"],
      ["file://.", "outside REPLICATE_INPUT_DIR"],
      ["file://missing.png", "does not exist"],
      ["file://", "names no file"],
    ];
    for (const [ref, message] of cases) {
      const error = await prepareInput({ x: ref }).catch((e) => e);
      expect(error, ref).toBeInstanceOf(LocalFileError);
      expect(error.message, ref).toContain(message);
      expect(error.fix, ref).toBeTruthy();
    }
  });

  it("refuses a file over the size limit", async () => {
    await writeFile(join(dir, "big.bin"), Buffer.alloc(1025));
    const error = await prepareInput({ x: "file://big.bin" }).catch((e) => e);
    expect(error).toBeInstanceOf(LocalFileError);
    expect(error.message).toContain("limit is 1024 bytes");
    expect(error.fix).toContain("REPLICATE_INPUT_MAX_MB");
    await writeFile(join(dir, "ok.bin"), Buffer.alloc(1024));
    await expectFile(await prepareInput("file://ok.bin"), "ok.bin", "application/octet-stream", "\0".repeat(1024));
  });

  it("reports an unreadable REPLICATE_INPUT_DIR", async () => {
    CONFIG.inputDir = join(base, "no-such-dir");
    const error = await prepareInput("file://cat.png").catch((e) => e);
    expect(error.message).toContain("does not exist");
  });
});

describe("resolveInputMaxBytes", () => {
  it("defaults to 25 MiB, caps at 100 MiB, ignores junk", () => {
    expect(resolveInputMaxBytes(undefined)).toBe(25 * 1024 * 1024);
    expect(resolveInputMaxBytes("")).toBe(25 * 1024 * 1024);
    expect(resolveInputMaxBytes("abc")).toBe(25 * 1024 * 1024);
    expect(resolveInputMaxBytes("-5")).toBe(25 * 1024 * 1024);
    expect(resolveInputMaxBytes("10")).toBe(10 * 1024 * 1024);
    expect(resolveInputMaxBytes("500")).toBe(100 * 1024 * 1024);
  });
});

describe("tools", () => {
  it("run_replicate_model sends a File in place of file://", async () => {
    replicateStub.run.mockResolvedValueOnce("ok");
    const result = await client.callTool({
      name: "run_replicate_model",
      arguments: { model: "owner/model", input: { prompt: "/hi", image: "file://cat.png" } },
    });
    expect(result.isError).toBeFalsy();
    const input = replicateStub.run.mock.calls[0][1].input;
    expect(input.prompt).toBe("/hi");
    await expectFile(input.image, "cat.png", "image/png", BYTES);
  });

  it("run_replicate_model refuses file:// when disabled, without calling Replicate", async () => {
    CONFIG.inputDir = undefined;
    const result = await client.callTool({
      name: "run_replicate_model",
      arguments: { model: "owner/model", input: { image: "file://cat.png" } },
    });
    expect(result.isError).toBe(true);
    expect(text(result)).toMatch(/^Error: Local files are disabled[\s\S]*\nFix: .*REPLICATE_INPUT_DIR/);
    expect(replicateStub.run).not.toHaveBeenCalled();
  });

  it("run_model sends nested Files and refuses paths outside", async () => {
    replicateStub.run.mockResolvedValueOnce("ok");
    const ok = await client.callTool({
      name: "run_model",
      arguments: {
        model_id: "black-forest-labs/flux-schnell",
        input: { prompt: "x", images: ["file://cat.png"] },
      },
    });
    expect(ok.isError).toBeFalsy();
    await expectFile(replicateStub.run.mock.calls[0][1].input.images[0], "cat.png", "image/png", BYTES);

    const bad = await client.callTool({
      name: "run_model",
      arguments: {
        model_id: "black-forest-labs/flux-schnell",
        input: { image: "file://../secret.txt" },
      },
    });
    expect(bad.isError).toBe(true);
    expect(text(bad)).toContain("outside REPLICATE_INPUT_DIR");
    expect(text(bad)).toContain("\nFix: ");
    expect(text(bad)).not.toContain("do-not-send");
    expect(replicateStub.run).toHaveBeenCalledTimes(1);
  });

  const editModel = {
    latest_version: {
      id: "v1",
      openapi_schema: {
        components: {
          schemas: {
            Input: {
              type: "object",
              properties: {
                prompt: { type: "string" },
                input_image: { type: "string", format: "uri" },
              },
            },
          },
        },
      },
    },
  };

  it("edit_image accepts file:// and sends a File", async () => {
    replicateStub.models.get.mockResolvedValueOnce(editModel);
    replicateStub.run.mockResolvedValueOnce("https://replicate.delivery/out.png");
    const result = await client.callTool({
      name: "edit_image",
      arguments: { prompt: "blue", image: "file://cat.png", support_image_mcp_response_type: false },
    });
    expect(result.isError).toBeFalsy();
    await expectFile(replicateStub.run.mock.calls[0][1].input.input_image, "cat.png", "image/png", BYTES);
  });

  it("edit_image still accepts https and refuses other schemes", async () => {
    replicateStub.models.get.mockResolvedValueOnce(editModel);
    replicateStub.run.mockResolvedValueOnce("https://replicate.delivery/out.png");
    const ok = await client.callTool({
      name: "edit_image",
      arguments: { prompt: "blue", image: "https://example.com/a.png", support_image_mcp_response_type: false },
    });
    expect(ok.isError).toBeFalsy();
    expect(replicateStub.run.mock.calls[0][1].input.input_image).toBe("https://example.com/a.png");

    const bad = await client.callTool({
      name: "edit_image",
      arguments: { prompt: "blue", image: "/etc/passwd" },
    });
    expect(bad.isError).toBe(true);
  });
});

describe("the real replicate client with a fake fetch", () => {
  // Checks the client's own handling of what prepareInput produces: every
  // File, nested or not, is uploaded to /files and replaced by its URL.
  it("uploads Files from prepareInput before creating the prediction", async () => {
    const calls: { url: string; body: unknown }[] = [];
    let n = 0;
    const fakeFetch = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const u = String(url);
      calls.push({ url: u, body: init?.body });
      if (u.endsWith("/files")) {
        n += 1;
        return new Response(JSON.stringify({ urls: { get: `https://api.replicate.com/v1/files/f${n}` } }), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ id: "p1", status: "starting" }), {
        status: 201,
        headers: { "Content-Type": "application/json" },
      });
    });
    const real = new Replicate({ auth: "r8_fake", fetch: fakeFetch as typeof fetch });
    const input = await prepareInput({
      prompt: "x",
      image: "file://cat.png",
      list: ["file://sub/voice.wav"],
      obj: { a: "file://cat.png" },
    });
    await real.predictions.create({ version: "v1", input });

    const uploads = calls.filter((c) => c.url.endsWith("/files"));
    expect(uploads).toHaveLength(3);
    const form = uploads[0].body as FormData;
    const content = form.get("content") as File;
    expect(content.name).toBe("cat.png");
    expect(content.type).toBe("image/png");
    expect(await content.text()).toBe(BYTES);

    const create = calls.find((c) => c.url.endsWith("/predictions"))!;
    expect(JSON.parse(String(create.body)).input).toEqual({
      prompt: "x",
      image: "https://api.replicate.com/v1/files/f1",
      list: ["https://api.replicate.com/v1/files/f2"],
      obj: { a: "https://api.replicate.com/v1/files/f3" },
    });
  });
});
