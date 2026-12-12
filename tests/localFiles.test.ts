import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appendFile, link, mkdir, mkdtemp, rename, rm, symlink, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import Replicate from "replicate";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";

// Hooks into the helper's open() to reproduce races deterministically.
const fsHooks = vi.hoisted(() => ({
  beforeOpen: undefined as undefined | (() => Promise<void>),
  afterHandleStat: undefined as undefined | (() => Promise<void>),
}));
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  const open: typeof actual.open = async (...args) => {
    await fsHooks.beforeOpen?.();
    const handle = await actual.open(...args);
    const realStat = handle.stat.bind(handle);
    handle.stat = (async (opts?: never) => {
      const st = await realStat(opts);
      await fsHooks.afterHandleStat?.();
      return st;
    }) as typeof handle.stat;
    return handle;
  };
  return { ...actual, open, default: { ...actual, open } };
});

// No network: every Replicate call the tools make goes to this stub.
const replicateStub = {
  files: { create: vi.fn() },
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
const { CONFIG, resolveInputMaxBytes, resolveInputDir } = await import("../src/config/index.js");
const { loadLocalFiles, prepareInput, LocalFileError, MAX_FILES_PER_CALL } = await import(
  "../src/utils/localFiles.js"
);
const { assertBuilt, runBin } = await import("./helpers.js");

/** Reads references into Files without uploading (what most checks need). */
const load = async (input: unknown) => (await loadLocalFiles(input)).value;
const uploadedUrl = (name: string) => `https://api.replicate.com/v1/files/${name}`;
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
  replicateStub.files.create.mockImplementation(async (file: File) => ({
    urls: { get: uploadedUrl(file.name) },
  }));

  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createServer().connect(serverSide);
  client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(clientSide);
});

afterEach(async () => {
  await client.close();
  Object.assign(CONFIG, saved);
  fsHooks.beforeOpen = undefined;
  fsHooks.afterHandleStat = undefined;
  await rm(base, { recursive: true, force: true });
  vi.clearAllMocks();
  clearEditSchemaCache();
});

async function expectFile(value: unknown, name: string, type: string, body: string) {
  expect(value).toBeInstanceOf(File);
  const file = value as File;
  expect(file.name).toBe(name);
  expect(file.type).toBe(type);
  expect(await file.text()).toBe(body);
}

async function expectRefused(input: unknown, message: string | RegExp) {
  const error = await load(input).catch((e) => e);
  expect(error, JSON.stringify(input)).toBeInstanceOf(LocalFileError);
  expect(error.message, JSON.stringify(input)).toMatch(message);
  expect(error.fix, JSON.stringify(input)).toBeTruthy();
  return error as InstanceType<typeof LocalFileError>;
}

describe("disabled (the default)", () => {
  it("REPLICATE_INPUT_DIR is unset in the test environment, so CONFIG.inputDir is off", () => {
    expect(process.env.REPLICATE_INPUT_DIR).toBeUndefined();
    expect(saved.inputDir).toBeUndefined();
  });

  it("refuses a file:// reference with a Fix hint", async () => {
    CONFIG.inputDir = undefined;
    const error = await expectRefused({ image: "file://cat.png" }, "disabled");
    expect(error.fix).toContain("REPLICATE_INPUT_DIR");
  });

  it("only a whole value without whitespace is a reference; other text passes as before", async () => {
    CONFIG.inputDir = undefined;
    const input = {
      a: "file://",
      b: "file:// is a URL scheme",
      c: "file://notes.txt explains it",
      d: "see file://cat.png",
      e: "/imagine a cat",
    };
    expect(await prepareInput(input)).toBe(input);
  });
});

describe("loadLocalFiles", () => {
  it("leaves inputs without references alone (same object, no upload)", async () => {
    const input = {
      prompt: "/imagine a cat at ./home/../etc/passwd",
      path_like: "/etc/passwd",
      image: "https://example.com/a.png",
      data: "data:image/png;base64,AAAA",
      n: 3,
      flag: true,
      nothing: null,
      list: ["a", "/b"],
    };
    expect(await prepareInput(input)).toBe(input);
    expect(replicateStub.files.create).not.toHaveBeenCalled();
  });

  it("reads relative, absolute and %-encoded references into Files, at any depth", async () => {
    await writeFile(join(dir, "my cat.png"), BYTES);
    const out = (await load({
      prompt: "make it blue",
      image: "file://cat.png",
      images: ["https://example.com/x.png", pathToFileURL(join(dir, "cat.png")).href],
      nested: { audio: "file://sub/voice.wav", spaced: "file://my%20cat.png" },
    })) as Record<string, any>;
    expect(out.prompt).toBe("make it blue");
    await expectFile(out.image, "cat.png", "image/png", BYTES);
    expect(out.images[0]).toBe("https://example.com/x.png");
    await expectFile(out.images[1], "cat.png", "image/png", BYTES);
    await expectFile(out.nested.audio, "voice.wav", "audio/wav", "wav");
    await expectFile(out.nested.spaced, "my cat.png", "image/png", BYTES);
  });

  it("accepts a bare string (edit_image's image field)", async () => {
    await expectFile(await load("file://cat.png"), "cat.png", "image/png", BYTES);
  });

  it.each([
    ["relative ..", () => "file://../secret.txt"],
    ["nested ..", () => "file://sub/../../secret.txt"],
    ["encoded ..", () => "file://%2e%2e/secret.txt"],
    ["absolute path outside", () => pathToFileURL(outside).href],
    ["absolute missing path outside", () => pathToFileURL(join(base, "nope.txt")).href],
    ["the sandbox itself", () => "file://."],
  ])("refuses %s", async (_label, ref) => {
    const error = await expectRefused({ x: ref() }, "outside REPLICATE_INPUT_DIR");
    expect(error.fix).toContain(dir);
  });

  // Rejected lexically, before realpath: on Windows a UNC path would open an
  // SMB connection to the named host inside realpath.
  it.each([
    "file://\\\\attacker\\share\\x.png",
    "file://%5C%5Cattacker%5Cshare%5Cx.png",
    "file:////attacker/share/x.png",
    "file://C:/Windows/win.ini",
    "file://C:%5CWindows%5Cwin.ini",
    "file://sub\\..\\..\\secret.txt",
    "file://%2Fetc%2Fpasswd",
    "file://bad%zz",
  ])("refuses %s as an invalid reference", async (ref) => {
    await expectRefused({ x: ref }, /not a valid file reference|outside REPLICATE_INPUT_DIR/);
  });

  it("refuses a symlink that points out of the sandbox", async () => {
    await symlink(outside, join(dir, "link.txt"));
    await symlink(base, join(dir, "linkdir"));
    await expectRefused({ x: "file://link.txt" }, "outside REPLICATE_INPUT_DIR");
    await expectRefused({ x: "file://linkdir/secret.txt" }, "outside REPLICATE_INPUT_DIR");
  });

  it("follows a symlink that stays inside the sandbox and keeps the link's name", async () => {
    await symlink(join(dir, "cat.png"), join(dir, "alias.png"));
    await expectFile(await load("file://alias.png"), "alias.png", "image/png", BYTES);
  });

  it("works when REPLICATE_INPUT_DIR itself is a symlink", async () => {
    await symlink(dir, join(base, "via-link"));
    CONFIG.inputDir = join(base, "via-link");
    await expectFile(await load("file://cat.png"), "cat.png", "image/png", BYTES);
    await expectFile(
      await load(pathToFileURL(join(base, "via-link", "cat.png")).href),
      "cat.png",
      "image/png",
      BYTES
    );
    await expectRefused("file://../secret.txt", "outside REPLICATE_INPUT_DIR");
  });

  it("refuses a hard link to a file outside the sandbox", async () => {
    await link(outside, join(dir, "hard.txt"));
    await expectRefused({ x: "file://hard.txt" }, "hard link");
  });

  it("refuses a directory swapped for an outside symlink between the checks and open()", async () => {
    // The outside twin of sandbox/sub/voice.wav holds the secret.
    await mkdir(join(base, "outdir"));
    await writeFile(join(base, "outdir", "voice.wav"), "do-not-send");
    fsHooks.beforeOpen = async () => {
      fsHooks.beforeOpen = undefined;
      await rename(join(dir, "sub"), join(dir, "sub-orig"));
      await symlink(join(base, "outdir"), join(dir, "sub"));
    };
    await expectRefused({ x: "file://sub/voice.wav" }, "outside REPLICATE_INPUT_DIR");
  });

  it("refuses the swap even when it is undone before the re-check", async () => {
    await mkdir(join(base, "outdir"));
    await writeFile(join(base, "outdir", "voice.wav"), "do-not-send");
    fsHooks.beforeOpen = async () => {
      fsHooks.beforeOpen = undefined;
      await rename(join(dir, "sub"), join(dir, "sub-orig"));
      await symlink(join(base, "outdir"), join(dir, "sub"));
    };
    fsHooks.afterHandleStat = async () => {
      fsHooks.afterHandleStat = undefined;
      await rm(join(dir, "sub"));
      await rename(join(dir, "sub-orig"), join(dir, "sub"));
    };
    await expectRefused({ x: "file://sub/voice.wav" }, "outside REPLICATE_INPUT_DIR");
  });

  it("refuses directories and missing files", async () => {
    await expectRefused({ x: "file://sub" }, "not a regular file");
    await expectRefused({ x: "file://missing.png" }, "does not exist");
  });

  it("refuses a file over the size limit and accepts one at the limit", async () => {
    await writeFile(join(dir, "big.bin"), Buffer.alloc(1025));
    const error = await expectRefused({ x: "file://big.bin" }, "limit is 1024 bytes");
    expect(error.fix).toContain("REPLICATE_INPUT_MAX_MB");
    await writeFile(join(dir, "ok.bin"), Buffer.alloc(1024));
    await expectFile(await load("file://ok.bin"), "ok.bin", "application/octet-stream", "\0".repeat(1024));
  });

  it("refuses a file that grows after fstat instead of reading it to EOF", async () => {
    await writeFile(join(dir, "grow.bin"), Buffer.alloc(10));
    fsHooks.afterHandleStat = async () => {
      fsHooks.afterHandleStat = undefined;
      await appendFile(join(dir, "grow.bin"), Buffer.alloc(5000));
    };
    await expectRefused({ x: "file://grow.bin" }, "changed while reading");
  });

  it(`refuses more than ${MAX_FILES_PER_CALL} files per call`, async () => {
    const ok = Array.from({ length: MAX_FILES_PER_CALL }, () => "file://cat.png");
    expect(((await load(ok)) as unknown[]).length).toBe(MAX_FILES_PER_CALL);
    await expectRefused([...ok, "file://cat.png"], "Too many local files");
  });

  it("does not overflow the stack on deeply nested input and does not scan past the depth cap", async () => {
    let deep: unknown = "file://cat.png";
    for (let i = 0; i < 20_000; i++) deep = [deep];
    const loaded = await loadLocalFiles(deep);
    expect(loaded.value).toBe(deep);
    expect(loaded.files).toBe(0);
    expect(await prepareInput(deep)).toBe(deep);
  });

  it("keeps an own __proto__ key as a key", async () => {
    const input = JSON.parse('{"__proto__": "file://cat.png", "a": "file://cat.png"}');
    const out = (await load(input)) as Record<string, unknown>;
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
    expect(Object.keys(out).sort()).toEqual(["__proto__", "a"]);
    await expectFile(Object.getOwnPropertyDescriptor(out, "__proto__")?.value, "cat.png", "image/png", BYTES);
  });

  it("reports an unreadable REPLICATE_INPUT_DIR", async () => {
    CONFIG.inputDir = join(base, "no-such-dir");
    await expectRefused("file://cat.png", "does not exist or cannot be read");
  });
});

describe("prepareInput uploads", () => {
  it("replaces Files with Replicate file URLs and passes the signal", async () => {
    const signal = new AbortController().signal;
    const out = await prepareInput({ a: "file://cat.png", b: ["x", { c: "file://sub/voice.wav" }] }, signal);
    expect(out).toEqual({ a: uploadedUrl("cat.png"), b: ["x", { c: uploadedUrl("voice.wav") }] });
    expect(replicateStub.files.create).toHaveBeenCalledTimes(2);
    expect(replicateStub.files.create.mock.calls[0][2]).toEqual({ signal });
  });

  it("refuses all files before uploading any when one reference is bad", async () => {
    await expectRefused({ a: "file://cat.png", b: "file://../secret.txt" }, "outside");
    const error = await prepareInput({ a: "file://cat.png", b: "file://../secret.txt" }).catch((e) => e);
    expect(error).toBeInstanceOf(LocalFileError);
    expect(replicateStub.files.create).not.toHaveBeenCalled();
  });
});

describe("REPLICATE_INPUT_DIR / REPLICATE_INPUT_MAX_MB parsing", () => {
  it("accepts a dedicated absolute directory and ~/subdir", () => {
    expect(resolveInputDir(undefined)).toEqual({});
    expect(resolveInputDir("  ")).toEqual({});
    expect(resolveInputDir(dir)).toEqual({ dir });
    expect(resolveInputDir("~/replicate-inputs")).toEqual({ dir: join(homedir(), "replicate-inputs") });
  });

  it.each([
    ["the root", "/", "file system root"],
    ["the home directory", "~", "home directory"],
    ["the home directory spelled out", homedir(), "home directory"],
    ["an ancestor of home", dirname(homedir()), /home directory|file system root/],
    ["a relative path", "inputs", "absolute path"],
    ["a dot path", "./inputs", "absolute path"],
  ])("refuses %s", (_label, value, message: string | RegExp) => {
    const { dir: d, error } = resolveInputDir(value);
    expect(d).toBeUndefined();
    expect(error).toMatch(message);
  });

  it("refuses a symlink to the home directory", async () => {
    await symlink(homedir(), join(base, "home-link"));
    expect(resolveInputDir(join(base, "home-link")).error).toContain("home directory");
  });

  it("defaults the size limit to 25 MiB, caps it at 100 MiB, ignores junk", () => {
    expect(resolveInputMaxBytes(undefined)).toBe(25 * 1024 * 1024);
    expect(resolveInputMaxBytes("")).toBe(25 * 1024 * 1024);
    expect(resolveInputMaxBytes("abc")).toBe(25 * 1024 * 1024);
    expect(resolveInputMaxBytes("-5")).toBe(25 * 1024 * 1024);
    expect(resolveInputMaxBytes("10")).toBe(10 * 1024 * 1024);
    expect(resolveInputMaxBytes("500")).toBe(100 * 1024 * 1024);
  });
});

describe("built binary", () => {
  it("refuses to start with a too-broad REPLICATE_INPUT_DIR", async () => {
    assertBuilt();
    const { code, stderr } = await runBin([], { REPLICATE_API_TOKEN: "r8_fake", REPLICATE_INPUT_DIR: "/" });
    expect(code).toBe(1);
    expect(stderr).toContain("REPLICATE_INPUT_DIR must not be the file system root");
  });
});

describe("tools", () => {
  it("run_replicate_model sends the uploaded URL in place of file://", async () => {
    replicateStub.run.mockResolvedValueOnce("ok");
    const result = await client.callTool({
      name: "run_replicate_model",
      arguments: { model: "owner/model", input: { prompt: "/hi", image: "file://cat.png" } },
    });
    expect(result.isError).toBeFalsy();
    expect(replicateStub.run.mock.calls[0][1].input).toEqual({ prompt: "/hi", image: uploadedUrl("cat.png") });
    await expectFile(replicateStub.files.create.mock.calls[0][0], "cat.png", "image/png", BYTES);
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
    expect(replicateStub.files.create).not.toHaveBeenCalled();
  });

  it("run_model sends nested uploads and refuses paths outside without leaking content", async () => {
    replicateStub.run.mockResolvedValueOnce("ok");
    const ok = await client.callTool({
      name: "run_model",
      arguments: {
        model_id: "black-forest-labs/flux-schnell",
        input: { prompt: "x", images: ["file://cat.png"] },
      },
    });
    expect(ok.isError).toBeFalsy();
    expect(replicateStub.run.mock.calls[0][1].input.images).toEqual([uploadedUrl("cat.png")]);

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

  it("edit_image uploads a file:// image", async () => {
    replicateStub.models.get.mockResolvedValueOnce(editModel);
    replicateStub.run.mockResolvedValueOnce("https://replicate.delivery/out.png");
    const result = await client.callTool({
      name: "edit_image",
      arguments: { prompt: "blue", image: "file://cat.png", support_image_mcp_response_type: false },
    });
    expect(result.isError).toBeFalsy();
    expect(replicateStub.run.mock.calls[0][1].input.input_image).toBe(uploadedUrl("cat.png"));
  });

  it("edit_image refuses file:// before any network call when disabled or outside", async () => {
    for (const [image, message] of [
      ["file://cat.png", "disabled"],
      ["file://../secret.txt", "outside"],
    ] as const) {
      if (message === "disabled") CONFIG.inputDir = undefined;
      else CONFIG.inputDir = dir;
      const result = await client.callTool({ name: "edit_image", arguments: { prompt: "blue", image } });
      expect(result.isError).toBe(true);
      expect(text(result)).toContain(message);
    }
    expect(replicateStub.models.get).not.toHaveBeenCalled();
    expect(replicateStub.files.create).not.toHaveBeenCalled();
    expect(replicateStub.run).not.toHaveBeenCalled();
  });

  it("edit_image still accepts https and refuses other values", async () => {
    replicateStub.models.get.mockResolvedValueOnce(editModel);
    replicateStub.run.mockResolvedValueOnce("https://replicate.delivery/out.png");
    const ok = await client.callTool({
      name: "edit_image",
      arguments: { prompt: "blue", image: "https://example.com/a.png", support_image_mcp_response_type: false },
    });
    expect(ok.isError).toBeFalsy();
    expect(replicateStub.run.mock.calls[0][1].input.input_image).toBe("https://example.com/a.png");

    for (const image of ["/etc/passwd", "file://", "file://a b.png"]) {
      const bad = await client.callTool({ name: "edit_image", arguments: { prompt: "blue", image } });
      expect(bad.isError, image).toBe(true);
    }
  });
});

describe("the real replicate client with a fake fetch", () => {
  const json = (body: unknown, status = 201) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

  function realClient(uploadStatus: number) {
    const calls: { url: string; body: unknown }[] = [];
    let n = 0;
    const fakeFetch = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const u = String(url);
      calls.push({ url: u, body: init?.body });
      if (u.endsWith("/files")) {
        n += 1;
        return uploadStatus === 201
          ? json({ urls: { get: `https://api.replicate.com/v1/files/f${n}` } })
          : json({ detail: "boom" }, uploadStatus);
      }
      return json({ id: "p1", status: "starting" });
    });
    const real = new Replicate({ auth: "r8_fake", fetch: fakeFetch as typeof fetch });
    // The helper uploads with the files API of whatever client the server uses.
    replicateStub.files.create.mockImplementation((...args: unknown[]) =>
      (real.files.create as (...a: unknown[]) => Promise<unknown>)(...args)
    );
    return { real, calls };
  }

  it("uploads every file to /files, then creates the prediction with their URLs", async () => {
    const { real, calls } = realClient(201);
    const input = await prepareInput({
      prompt: "x",
      image: "file://cat.png",
      list: ["file://sub/voice.wav"],
      obj: { a: "file://cat.png" },
    });
    await real.predictions.create({ version: "v1", input });

    const uploads = calls.filter((c) => c.url.endsWith("/files"));
    expect(uploads).toHaveLength(3);
    const content = (uploads[0].body as FormData).get("content") as File;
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

  it("a failed upload fails the call instead of inlining the file as a data: URI", async () => {
    const { calls } = realClient(500);
    const error = await prepareInput({ image: "file://cat.png" }).catch((e) => e);
    expect(error).toBeInstanceOf(Error);
    expect(calls.some((c) => c.url.endsWith("/predictions"))).toBe(false);
    expect(JSON.stringify(calls)).not.toContain(Buffer.from(BYTES).toString("base64"));
  });
});
