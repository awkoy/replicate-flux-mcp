import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import {
  MAX_INLINE_AUDIO_BYTES,
  MAX_INLINE_IMAGE_BYTES,
  describeOutput,
  mimeFromUrl,
  outputToContent,
  outputToText,
} from "../src/utils/outputContent.js";

// No network: every Replicate call goes to this stub.
const replicateStub = {
  run: vi.fn(),
  predictions: { get: vi.fn(), create: vi.fn(), list: vi.fn() },
  models: { get: vi.fn() },
  paginate: vi.fn(async function* () {}),
};
vi.mock("../src/services/replicate.js", () => ({
  replicate: replicateStub,
  pollForCompletion: vi.fn(async () => null),
}));

const { createServer } = await import("../src/server/index.js");
const { CONFIG } = await import("../src/config/index.js");

/**
 * A FileOutput look-alike. Like the real one (replicate/lib/stream.js) url()
 * returns a URL object, toString() the raw URL, and the body is read once.
 */
const fileOutput = (url: string, type = "application/octet-stream", body: string | Uint8Array = "bytes") => {
  let read = false;
  return {
    url: () => new URL(url),
    toString: () => url,
    blob: vi.fn(async () => {
      const data = read ? new Uint8Array() : typeof body === "string" ? Buffer.from(body) : body;
      read = true;
      return new Blob([data], { type });
    }),
  };
};

type Block = { type: string; text?: string; data?: string; mimeType?: string };
const texts = (content: unknown) =>
  (content as Block[]).filter((c) => c.type === "text").map((c) => c.text ?? "");

describe("describeOutput (pure)", () => {
  it("joins streamed language-model fragments into one text", () => {
    const d = describeOutput(["The", " capital", " of France", " is Paris", ".\n"]);
    expect(d).toEqual({ shape: "text", text: "The capital of France is Paris.\n", files: [] });
  });

  it("puts labels and captions on separate lines instead of gluing them", () => {
    expect(describeOutput(["cat", "dog", "bird"]).text).toBe("cat\ndog\nbird");
    expect(describeOutput(["a cat on a mat", "a dog in a park"]).text).toBe(
      "a cat on a mat\na dog in a park"
    );
  });

  it("keeps a fragment that the client turned into a FileOutput verbatim", () => {
    const d = describeOutput(["See ", fileOutput("https://example.com/docs"), " for details."]);
    expect(d.shape).toBe("text");
    expect(d.text).toBe("See https://example.com/docs for details.");
    expect(d.files).toEqual([]);
  });

  it("reads primitives readably", () => {
    expect(describeOutput(0.93)).toMatchObject({ shape: "primitive", text: "0.93" });
    expect(describeOutput(false)).toMatchObject({ shape: "primitive", text: "false" });
    expect(describeOutput(null)).toMatchObject({ shape: "empty", text: "null" });
    expect(describeOutput(undefined)).toMatchObject({ shape: "empty", text: "null" });
    expect(describeOutput("plain")).toMatchObject({ shape: "text", text: "plain" });
  });

  it("finds files nested in objects and keeps their URLs in the JSON", () => {
    const output = {
      video: fileOutput("https://replicate.delivery/x/out.mp4"),
      frames: [fileOutput("https://replicate.delivery/x/f0.png"), fileOutput("https://replicate.delivery/x/f1.png")],
      meta: { seconds: 5, "mesh file": fileOutput("https://replicate.delivery/x/m.glb") },
      caption: "a running dog",
    };
    const d = describeOutput(output);
    expect(d.shape).toBe("structured");
    expect(d.files.map((f) => [f.path, f.mimeType, f.kind])).toEqual([
      ["output.video", "video/mp4", "video"],
      ["output.frames[0]", "image/png", "image"],
      ["output.frames[1]", "image/png", "image"],
      ['output.meta["mesh file"]', "model/gltf-binary", "3D model"],
    ]);
    const json = JSON.parse(d.json!);
    expect(json).toEqual({
      video: "https://replicate.delivery/x/out.mp4",
      frames: ["https://replicate.delivery/x/f0.png", "https://replicate.delivery/x/f1.png"],
      meta: { seconds: 5, "mesh file": "https://replicate.delivery/x/m.glb" },
      caption: "a running dog",
    });
    // The old JSON.stringify turned every FileOutput into {}.
    expect(d.json).not.toContain("{}");
  });

  it("tells a single file and a list of files apart from structured output", () => {
    expect(describeOutput(fileOutput("https://replicate.delivery/a.webp")).shape).toBe("file");
    expect(
      describeOutput([fileOutput("https://replicate.delivery/a.webp"), fileOutput("https://replicate.delivery/b.webp")]).shape
    ).toBe("files");
    expect(describeOutput([fileOutput("https://replicate.delivery/a.webp"), 3]).shape).toBe("structured");
  });

  it("names many file types and never prints a data: URI in full", () => {
    const table: [string, string][] = [
      ["https://replicate.delivery/a.mp4", "video/mp4"],
      ["https://replicate.delivery/a.webm", "video/webm"],
      ["https://replicate.delivery/a.MOV", "video/quicktime"],
      ["https://replicate.delivery/a.mp3", "audio/mpeg"],
      ["https://replicate.delivery/a.wav", "audio/wav"],
      ["https://replicate.delivery/a.flac", "audio/flac"],
      ["https://replicate.delivery/a.ogg", "audio/ogg"],
      ["https://replicate.delivery/a.glb", "model/gltf-binary"],
      ["https://replicate.delivery/a.gltf", "model/gltf+json"],
      ["https://replicate.delivery/a.obj", "model/obj"],
      ["https://replicate.delivery/a.pdf", "application/pdf"],
      ["https://replicate.delivery/a.json?x=1", "application/json"],
      ["https://replicate.delivery/a.txt", "text/plain"],
      ["https://replicate.delivery/a.zip", "application/zip"],
      ["https://replicate.delivery/noext", "application/octet-stream"],
      ["data:audio/wav;base64,AAAA", "audio/wav"],
    ];
    for (const [url, mime] of table) expect(mimeFromUrl(url), url).toBe(mime);

    const big = `data:image/png;base64,${"A".repeat(10_000)}`;
    const { urls } = outputToText({ image: fileOutput(big) });
    expect(urls[0]).toMatch(/^output\.image: data:image\/png;base64,… \(9\.8 KB inline data\) \(image, image\/png\)$/);
  });
});

describe("outputToContent", () => {
  it("inlines images under the limit and links larger ones", async () => {
    const small = fileOutput("https://replicate.delivery/s.png", "image/png", "png-bytes");
    const large = fileOutput("https://replicate.delivery/l.png", "image/png", new Uint8Array(MAX_INLINE_IMAGE_BYTES + 1));
    const content = (await outputToContent([small, large], "both")) as Block[];
    expect(content.filter((c) => c.type === "image")).toEqual([
      { type: "image", data: Buffer.from("png-bytes").toString("base64"), mimeType: "image/png" },
    ]);
    expect(texts(content).join("\n")).toContain("over the 5.0 MB inline limit");
    expect(texts(content)).toContain("Output URL: https://replicate.delivery/s.png (image, image/png)");
  });

  it("returns audio as an audio block, within its limit, and never reads a video", async () => {
    const audio = fileOutput("https://replicate.delivery/a.mp3", "audio/mpeg", "mp3");
    const video = fileOutput("https://replicate.delivery/v.mp4", "video/mp4", "mp4");
    const content = (await outputToContent({ audio, video }, "base64")) as Block[];
    expect(content.find((c) => c.type === "audio")).toEqual({
      type: "audio",
      data: Buffer.from("mp3").toString("base64"),
      mimeType: "audio/mpeg",
    });
    expect(video.blob).not.toHaveBeenCalled();
    expect(texts(content).join("\n")).toContain("output.video is a video, video/mp4, not inlined");

    const huge = fileOutput("https://replicate.delivery/a.wav", "audio/wav", new Uint8Array(MAX_INLINE_AUDIO_BYTES + 1));
    const over = (await outputToContent(huge, "base64")) as Block[];
    expect(over.some((c) => c.type === "audio")).toBe(false);
    expect(texts(over).join("\n")).toContain("inline limit");
  });

  it("reads no bytes at all with return_as url", async () => {
    const image = fileOutput("https://replicate.delivery/s.png", "image/png");
    await outputToContent([image], "url");
    expect(image.blob).not.toHaveBeenCalled();
  });

  it("fetches a plain URL string only from Replicate's file host", async () => {
    const fetchStub = vi.fn(async () => new Response("img", { headers: { "content-type": "image/png" } }));
    vi.stubGlobal("fetch", fetchStub);
    try {
      const content = (await outputToContent(
        ["https://replicate.delivery/p.png", "https://evil.example/p.png"],
        "base64"
      )) as Block[];
      expect(fetchStub).toHaveBeenCalledTimes(1);
      expect(content.filter((c) => c.type === "image")).toHaveLength(1);
      expect(texts(content).join("\n")).toContain("not on Replicate's file host");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("run_replicate_model and run_model with outputs of any shape (Replicate mocked)", () => {
  let client: Client;
  let dir: string;

  beforeEach(async () => {
    dir = resolve(await mkdtemp(join(tmpdir(), "replicate-shapes-")));
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await createServer().connect(serverSide);
    client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(clientSide);
  });

  afterEach(async () => {
    await client.close();
    CONFIG.outputDir = undefined;
    replicateStub.run.mockReset();
    await rm(dir, { recursive: true, force: true });
  });

  const runReplicate = (return_as = "url") =>
    client.callTool({
      name: "run_replicate_model",
      arguments: { model: "meta/meta-llama-3-8b-instruct", input: { prompt: "hi" }, return_as },
    });
  const runModel = () =>
    // run_model only accepts allowlisted ids; the output shape is what is under test.
    client.callTool({ name: "run_model", arguments: { model_id: "minimax/video-01", input: {} } });

  it("a language model's token list comes back as one text block", async () => {
    replicateStub.run.mockResolvedValueOnce(["Hello", ",", " world", "!"]);
    const result = await runReplicate();
    expect(result.content).toEqual([{ type: "text", text: "Hello, world!" }]);

    replicateStub.run.mockResolvedValueOnce(["Hello", ",", " world", "!"]);
    expect(texts((await runModel()).content)).toEqual([
      "Model: minimax/video-01",
      "Output:\nHello, world!",
    ]);
  });

  it("numbers, booleans and null are readable", async () => {
    replicateStub.run.mockResolvedValueOnce(0.5);
    expect(texts((await runReplicate()).content)).toEqual(["0.5"]);
    replicateStub.run.mockResolvedValueOnce(true);
    expect(texts((await runReplicate()).content)).toEqual(["true"]);
    replicateStub.run.mockResolvedValueOnce(null);
    expect(texts((await runReplicate()).content)).toEqual(["Model returned no output (null)."]);
  });

  it("nested files keep their links, are listed with paths and are saved", async () => {
    CONFIG.outputDir = dir;
    const output = () => ({
      video: fileOutput("https://replicate.delivery/n/clip.mp4", "video/mp4", "mp4"),
      poster: fileOutput("https://replicate.delivery/n/poster.png", "image/png", "png"),
      score: 0.9,
    });
    const first = output();
    const posterBlob = first.poster.blob; // saveOutput.ts swaps blob() for a cached one
    replicateStub.run.mockResolvedValueOnce(first);
    const result = await runReplicate("both");
    const t = texts(result.content);
    expect(t[0]).toContain('"video": "https://replicate.delivery/n/clip.mp4"');
    expect(t[0]).toContain('"score": 0.9');
    expect(t[1]).toBe(
      "Files in output:\n" +
        "- output.video: https://replicate.delivery/n/clip.mp4 (video, video/mp4)\n" +
        "- output.poster: https://replicate.delivery/n/poster.png (image, image/png)"
    );
    // Saving read the poster first; the inline image still has its bytes.
    expect((result.content as Block[]).find((c) => c.type === "image")?.data).toBe(
      Buffer.from("png").toString("base64")
    );
    expect(posterBlob).toHaveBeenCalledTimes(1);
    expect(t.at(-1)!.split("\n").filter((l) => l.startsWith("Saved to:"))).toHaveLength(2);

    replicateStub.run.mockResolvedValueOnce(output());
    const run = texts((await runModel()).content);
    expect(run[1]).toBe(
      "Output URLs:\n" +
        "output.video: https://replicate.delivery/n/clip.mp4 (video, video/mp4)\n" +
        "output.poster: https://replicate.delivery/n/poster.png (image, image/png)"
    );
    expect(run.at(-1)).toContain('"video": "https://replicate.delivery/n/clip.mp4"');

    const files = (await readdir(dir)).map((f) => f.split(".").pop()).sort();
    expect(files).toEqual(["mp4", "mp4", "png", "png"]);
  });

  it("names the type of a single non-image file", async () => {
    replicateStub.run.mockResolvedValueOnce(fileOutput("https://replicate.delivery/m/song.flac", "audio/flac"));
    expect(texts((await runReplicate()).content)).toEqual([
      "Output URL: https://replicate.delivery/m/song.flac (audio, audio/flac)",
    ]);
    replicateStub.run.mockResolvedValueOnce(fileOutput("https://replicate.delivery/m/mesh.glb"));
    expect(texts((await runModel()).content)[1]).toBe(
      "Output URLs:\nhttps://replicate.delivery/m/mesh.glb (3D model, model/gltf-binary)"
    );
  });
});
