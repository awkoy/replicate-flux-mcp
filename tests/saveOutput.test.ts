import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";

// No network: every Replicate call goes to this stub.
const replicateStub = {
  run: vi.fn(),
  predictions: { get: vi.fn(), create: vi.fn(), list: vi.fn() },
  models: { get: vi.fn() },
  paginate: vi.fn(async function* () {}),
  // Downloads of run_replicate_model's file outputs (see succeeded() below).
  fetch: vi.fn(),
};
vi.mock("../src/services/replicate.js", () => ({
  replicate: replicateStub,
  pollForCompletion: vi.fn(async (prediction: unknown) => ({ prediction, done: true })),
}));

// Lets one test force a file-name collision; everything else uses the real thing.
const cryptoSpy = vi.hoisted(() => ({ randomBytes: undefined as undefined | ((n: number) => Buffer) }));
vi.mock("node:crypto", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:crypto")>();
  return {
    ...actual,
    randomBytes: (n: number) => (cryptoSpy.randomBytes ?? actual.randomBytes)(n),
  };
});

const { createServer } = await import("../src/server/index.js");
const { CONFIG, resolveOutputDir } = await import("../src/config/index.js");

const BYTES = "fake-image-bytes";

/**
 * A FileOutput look-alike that, like the real one, can only be read once.
 * url() returns a string as in tests/server.test.ts (the real one returns a URL).
 */
const fileOutput = (url: string, type = "image/webp", body = BYTES) => {
  let read = false;
  return {
    url: () => url,
    blob: vi.fn(async () => {
      const data = read ? "" : body;
      read = true;
      return new Blob([Buffer.from(data)], { type });
    }),
  };
};

/**
 * run_replicate_model creates the prediction itself and makes the FileOutputs
 * from its output URLs; `files` maps each URL to the content type and body
 * the stubbed download returns.
 */
const succeeded = (output: unknown, files: Record<string, [string, string]> = {}) => {
  replicateStub.predictions.create.mockResolvedValueOnce({ id: "p1", status: "succeeded", output });
  replicateStub.fetch.mockImplementation(async (url: string) => {
    const [type, body] = files[url] ?? ["image/webp", BYTES];
    return new Response(body, { headers: { "content-type": type } });
  });
};

const NAME = /^\d{8}T\d{9}Z-[a-z_]+-[0-9a-f]{8}\.[a-z0-9]{1,5}$/;
type Text = { type: string; text?: string; data?: string };

let client: Client;
let dir: string;

beforeEach(async () => {
  dir = resolve(await mkdtemp(join(tmpdir(), "replicate-out-")));
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createServer().connect(serverSide);
  client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(clientSide);
});

afterEach(async () => {
  await client.close();
  CONFIG.outputDir = undefined;
  cryptoSpy.randomBytes = undefined;
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  await rm(dir, { recursive: true, force: true });
});

const texts = (result: { content: unknown }) =>
  (result.content as Text[]).filter((c) => c.type === "text").map((c) => c.text ?? "");

describe("REPLICATE_OUTPUT_DIR config", () => {
  it("is off when unset or blank, absolute when set", () => {
    expect(resolveOutputDir(undefined)).toBeUndefined();
    expect(resolveOutputDir("  ")).toBeUndefined();
    expect(resolveOutputDir("out/images")).toBe(resolve("out/images"));
    expect(resolveOutputDir("~/pics")).toMatch(/^\/.*\/pics$/);
  });
});

describe("saving off (default)", () => {
  it("generate_image behaves exactly as before and writes nothing", async () => {
    expect(CONFIG.outputDir).toBeUndefined();
    const output = fileOutput("https://replicate.delivery/x.webp");
    replicateStub.run.mockResolvedValueOnce([output]);

    const result = await client.callTool({ name: "generate_image", arguments: { prompt: "fox" } });

    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toEqual({
      url: "https://replicate.delivery/x.webp",
      prompt: "fox",
      format: "webp",
      aspect_ratio: "1:1",
    });
    expect((result.content as Text[]).map((c) => c.type)).toEqual(["text", "image", "text"]);
    expect(texts(result).join("\n")).not.toMatch(/saved/i);
    expect(output.blob).toHaveBeenCalledTimes(1);
    expect(await readdir(dir)).toEqual([]);
  });
});

describe("saving on", () => {
  beforeEach(() => {
    CONFIG.outputDir = dir;
  });

  it("generate_image saves the same bytes it inlines, downloading once", async () => {
    const output = fileOutput("https://replicate.delivery/abc/out-0.webp");
    const download = output.blob; // saving swaps in a cached reader, keep the original
    replicateStub.run.mockResolvedValueOnce([output]);

    const result = await client.callTool({ name: "generate_image", arguments: { prompt: "fox" } });

    expect(result.isError).toBeFalsy();
    const files = await readdir(dir);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(NAME);
    expect(files[0]).toMatch(/-generate_image-.*\.webp$/);
    const saved = join(dir, files[0]);
    expect(await readFile(saved, "utf8")).toBe(BYTES);
    expect((result.structuredContent as { saved_path: string }).saved_path).toBe(saved);
    expect(texts(result)).toContain(`Saved to: ${saved}`);
    const image = (result.content as Text[]).find((c) => c.type === "image");
    expect(Buffer.from(image!.data!, "base64").toString()).toBe(BYTES);
    expect(download).toHaveBeenCalledTimes(1);
  });

  it("generate_image returns and saves every image when num_outputs > 1", async () => {
    const urls = [0, 1, 2].map((i) => `https://replicate.delivery/abc/out-${i}.webp`);
    replicateStub.run.mockResolvedValueOnce(urls.map((u, i) => fileOutput(u, "image/webp", `img-${i}`)));

    const result = await client.callTool({
      name: "generate_image",
      arguments: { prompt: "fox", num_outputs: 3 },
    });

    expect(result.isError).toBeFalsy();
    const structured = result.structuredContent as { url: string; urls: string[]; saved_path: string };
    expect(structured.url).toBe(urls[0]);
    expect(structured.urls).toEqual(urls);
    const images = (result.content as Text[]).filter((c) => c.type === "image");
    expect(images.map((c) => Buffer.from(c.data!, "base64").toString())).toEqual(["img-0", "img-1", "img-2"]);
    for (const url of urls) expect(texts(result).join("\n")).toContain(url);
    const files = await readdir(dir);
    expect(files).toHaveLength(3);
    const bodies = await Promise.all(files.map((f) => readFile(join(dir, f), "utf8")));
    expect(bodies.sort()).toEqual(["img-0", "img-1", "img-2"]);
    expect(await readFile(structured.saved_path, "utf8")).toBe("img-0");
  });

  it("edit_image saves the edited image", async () => {
    replicateStub.models.get.mockResolvedValueOnce({
      latest_version: {
        openapi_schema: {
          components: {
            schemas: {
              Input: {
                properties: { prompt: { type: "string" }, input_image: { type: "string", format: "uri" } },
              },
            },
          },
        },
      },
    });
    replicateStub.run.mockResolvedValueOnce(fileOutput("https://replicate.delivery/abc/edit.png", "image/png"));

    const result = await client.callTool({
      name: "edit_image",
      arguments: { prompt: "make it blue", image: "https://example.com/in.png" },
    });

    expect(result.isError, JSON.stringify(result.content)).toBeFalsy();
    const files = await readdir(dir);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/-edit_image-.*\.png$/);
    const saved = join(dir, files[0]);
    expect(await readFile(saved, "utf8")).toBe(BYTES);
    expect((result.structuredContent as { saved_path: string }).saved_path).toBe(saved);
    expect(texts(result)).toContain(`Saved to: ${saved}`);
    const image = (result.content as Text[]).find((c) => c.type === "image");
    expect(Buffer.from(image!.data!, "base64").toString()).toBe(BYTES);
  });

  it("saves when the inline image is turned off, with the requested format", async () => {
    replicateStub.run.mockResolvedValueOnce([
      fileOutput("https://replicate.delivery/y", "application/octet-stream"),
    ]);
    const result = await client.callTool({
      name: "generate_image",
      arguments: { prompt: "logo", output_format: "png", support_image_mcp_response_type: false },
    });
    expect((result.content as Text[]).every((c) => c.type === "text")).toBe(true);
    const files = await readdir(dir);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/\.png$/);
  });

  it("generate_multiple_images and generate_image_variants save every image", async () => {
    replicateStub.run.mockImplementation(async () => [
      fileOutput(`https://replicate.delivery/${Math.random()}.webp`),
    ]);
    const multi = await client.callTool({
      name: "generate_multiple_images",
      arguments: { prompts: ["a", "b"] },
    });
    const variants = await client.callTool({
      name: "generate_image_variants",
      arguments: { prompt: "c", num_variants: 3 },
    });
    replicateStub.run.mockReset();

    const images = (multi.structuredContent as { images: { saved_path?: string }[] }).images;
    const vars = (variants.structuredContent as { variants: { saved_path?: string }[] }).variants;
    expect(images.every((i) => i.saved_path?.startsWith(dir))).toBe(true);
    expect(vars.every((v) => v.saved_path?.startsWith(dir))).toBe(true);
    const files = await readdir(dir);
    expect(files).toHaveLength(5);
    expect(new Set(files).size).toBe(5);
    expect(files.every((f) => NAME.test(f))).toBe(true);
  });

  it("generate_svg saves the markup it already fetched", async () => {
    const svg = "<svg xmlns='http://www.w3.org/2000/svg'/>";
    const fetchStub = vi.fn(async () => new Response(svg));
    vi.stubGlobal("fetch", fetchStub);
    const output = fileOutput("https://replicate.delivery/z.svg", "image/svg+xml", svg);
    replicateStub.run.mockResolvedValueOnce(output);

    const result = await client.callTool({ name: "generate_svg", arguments: { prompt: "icon" } });

    expect(result.isError).toBeFalsy();
    const files = await readdir(dir);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/-generate_svg-.*\.svg$/);
    expect(await readFile(join(dir, files[0]), "utf8")).toBe(svg);
    expect(fetchStub).toHaveBeenCalledTimes(1);
    expect(output.blob).not.toHaveBeenCalled();
  });

  it("run_replicate_model and run_model save file outputs with an extension from the content type", async () => {
    const svg = "<svg/>";
    succeeded(
      ["https://replicate.delivery/v/video", "https://replicate.delivery/v/icon.svg", "plain text output"],
      {
        "https://replicate.delivery/v/video": ["video/mp4", "mp4-bytes"],
        "https://replicate.delivery/v/icon.svg": ["image/svg+xml", svg],
      }
    );
    const result = await client.callTool({
      name: "run_replicate_model",
      arguments: { model: "someone/video", input: {}, return_as: "both" },
    });
    expect(result.isError).toBeFalsy();
    // The SVG branch still inlines the markup although saving read the stream first.
    expect(texts(result)).toContain(svg);
    expect(texts(result).filter((t) => t.startsWith("Saved to:"))).toHaveLength(1);
    expect(texts(result).at(-1)!.split("\n")).toHaveLength(2);

    replicateStub.run.mockResolvedValueOnce(
      fileOutput("https://replicate.delivery/w/out.mp4", "application/octet-stream")
    );
    const run = await client.callTool({
      name: "run_model",
      arguments: { model_id: "minimax/video-01", input: {} },
    });
    expect(texts(run).some((t) => t.startsWith("Saved to:"))).toBe(true);

    const files = (await readdir(dir)).sort();
    expect(files).toHaveLength(3);
    expect(files.filter((f) => f.includes("-run_replicate_model-")).map((f) => f.split(".").pop()).sort())
      .toEqual(["mp4", "svg"]);
    expect(files.find((f) => f.includes("-run_model-"))).toMatch(/\.mp4$/);
  });

  it("never takes a path from the URL or prompt", async () => {
    const output = fileOutput(
      "https://replicate.delivery/a/..%2F..%2F..%2Fetc%2Fpasswd/../../evil.png",
      "image/png"
    );
    replicateStub.run.mockResolvedValueOnce([output]);
    await client.callTool({
      name: "generate_image",
      arguments: { prompt: "../../../../tmp/evil", output_format: "png" },
    });
    const files = await readdir(dir);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(NAME);
    expect(files[0]).not.toContain("evil");
  });

  it("refuses to download from a host that is not Replicate's", async () => {
    succeeded(["https://169.254.169.254/latest/meta-data.png"]);
    const result = await client.callTool({
      name: "run_replicate_model",
      arguments: { model: "someone/model", input: {}, return_as: "url" },
    });
    expect(result.isError).toBeFalsy();
    expect(texts(result).join("\n")).toContain("not a Replicate file URL");
    expect(replicateStub.fetch).not.toHaveBeenCalled();
    expect(await readdir(dir)).toEqual([]);
  });

  it("never overwrites an existing file", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-01-02T03:04:05.678Z"));
    const ids = ["aaaaaaaa", "aaaaaaaa", "bbbbbbbb"];
    cryptoSpy.randomBytes = () => Buffer.from(ids.shift() ?? "cccccccc", "hex");
    const existing = join(dir, "20260102T030405678Z-generate_image-aaaaaaaa.webp");
    await writeFile(existing, "keep me");

    replicateStub.run.mockResolvedValueOnce([fileOutput("https://replicate.delivery/x.webp")]);
    const result = await client.callTool({ name: "generate_image", arguments: { prompt: "x" } });

    expect(await readFile(existing, "utf8")).toBe("keep me");
    const saved = join(dir, "20260102T030405678Z-generate_image-bbbbbbbb.webp");
    expect((result.structuredContent as { saved_path: string }).saved_path).toBe(saved);
    expect(await readFile(saved, "utf8")).toBe(BYTES);
  });

  it("a save failure does not fail the tool call", async () => {
    const blocker = join(dir, "not-a-directory");
    await writeFile(blocker, "");
    CONFIG.outputDir = join(blocker, "out");
    replicateStub.run.mockResolvedValueOnce([fileOutput("https://replicate.delivery/x.webp")]);

    const result = await client.callTool({ name: "generate_image", arguments: { prompt: "x" } });

    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).not.toHaveProperty("saved_path");
    expect((result.content as Text[]).some((c) => c.type === "image")).toBe(true);
    const line = texts(result).find((t) => t.startsWith("Not saved to REPLICATE_OUTPUT_DIR"));
    expect(line).toContain("ENOTDIR");
    expect(line).toContain("expires");
  });
});
