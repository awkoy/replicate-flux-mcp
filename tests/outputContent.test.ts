import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import {
  MAX_INLINE_IMAGE_BYTES,
  concatenateFromSchema,
  describeOutput,
  findOutputFiles,
  mimeFromUrl,
  outputToContent,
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
const images = (content: unknown) => (content as Block[]).filter((c) => c.type === "image");

describe("describeOutput: joining text (review 1)", () => {
  const text = (output: unknown, concatenate?: boolean) =>
    describeOutput(output, { concatenate }).text;

  it("without a schema, joins streamed pieces seamlessly, whatever the script", () => {
    expect(text(["The", " capital", " is Paris", ".\n"])).toBe("The capital is Paris.\n");
    expect(text(["你好", "，", "世界", "。"])).toBe("你好，世界。");
    expect(text(["Yes", "."])).toBe("Yes.");
    expect(text(["", "4"])).toBe("4");
    expect(describeOutput(["Hi"]).shape).toBe("text");
  });

  it("without a schema, puts plain lists of sentences on separate lines", () => {
    expect(text(["a cat on a mat", "a dog in a park"])).toBe("a cat on a mat\na dog in a park");
  });

  it("follows the schema hint when there is one", () => {
    expect(text(["a cat ", "a dog"], false)).toBe("a cat \na dog");
    expect(text(["cat", "dog"], false)).toBe("cat\ndog");
    expect(text(["a cat on a mat", "a dog in a park"], true)).toBe("a cat on a mata dog in a park");
  });

  it("reads the hint from a model's OpenAPI schema", () => {
    const schema = (Output: unknown) => ({ components: { schemas: { Output } } });
    expect(
      concatenateFromSchema(
        schema({ type: "array", items: { type: "string" }, "x-cog-array-type": "iterator", "x-cog-array-display": "concatenate" })
      )
    ).toBe(true);
    expect(concatenateFromSchema(schema({ type: "array", items: { type: "string" }, "x-cog-array-type": "iterator" }))).toBe(true);
    expect(concatenateFromSchema(schema({ type: "array", items: { type: "string" } }))).toBe(false);
    expect(
      concatenateFromSchema(schema({ type: "array", items: { type: "string", format: "uri" }, "x-cog-array-type": "iterator" }))
    ).toBe(false);
    expect(concatenateFromSchema(schema({ type: "string" }))).toBeUndefined();
    expect(concatenateFromSchema(undefined)).toBeUndefined();
  });

  it("with the schema saying concatenate, keeps a piece the client turned into a file verbatim", () => {
    const output = ["See ", fileOutput("https://example.com/docs"), " for details."];
    expect(describeOutput(output, { concatenate: true })).toEqual({
      shape: "text",
      text: "See https://example.com/docs for details.",
      files: [],
    });
  });
});

describe("describeOutput: shapes", () => {
  it("reads primitives readably", () => {
    expect(describeOutput(0.93)).toMatchObject({ shape: "primitive", text: "0.93" });
    expect(describeOutput(false)).toMatchObject({ shape: "primitive", text: "false" });
    expect(describeOutput(null)).toMatchObject({ shape: "empty", text: "null" });
    expect(describeOutput("plain")).toMatchObject({ shape: "text", text: "plain" });
  });

  it("treats only https: and data: strings as files, like the client (review 5)", () => {
    expect(describeOutput("http://example.com/a.png")).toMatchObject({ shape: "text", files: [] });
    expect(describeOutput("https://replicate.delivery/a.png").files).toHaveLength(1);
    expect(describeOutput("data:image/png;base64,AAAA").files).toHaveLength(1);
  });

  it("finds files nested in objects and keeps their URLs in the JSON", () => {
    const output = {
      video: fileOutput("https://replicate.delivery/x/out.mp4"),
      frames: [fileOutput("https://replicate.delivery/x/f0.png")],
      meta: { seconds: 5, "mesh file": fileOutput("https://replicate.delivery/x/m.glb") },
    };
    const d = describeOutput(output);
    expect(d.shape).toBe("structured");
    expect(d.files.map((f) => [f.path, f.mimeType, f.kind])).toEqual([
      ["output.video", "video/mp4", "video"],
      ["output.frames[0]", "image/png", "image"],
      ['output.meta["mesh file"]', "model/gltf-binary", "3D model"],
    ]);
    expect(JSON.parse(d.json!)).toEqual({
      video: "https://replicate.delivery/x/out.mp4",
      frames: ["https://replicate.delivery/x/f0.png"],
      meta: { seconds: 5, "mesh file": "https://replicate.delivery/x/m.glb" },
    });
  });

  it("keeps a flat array of strings and files item by item (review 6)", () => {
    const d = describeOutput(["a caption", fileOutput("https://replicate.delivery/a.png"), 3]);
    expect(d.shape).toBe("list");
    expect(d.items!.map((i) => ("text" in i ? i.text : i.file.path))).toEqual(["a caption", "output[1]", "3"]);
  });

  it("knows the common file types", () => {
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
  });
});

describe("outputToContent", () => {
  it("keeps the familiar Output URL line for images and puts other types on their own line (review 3)", async () => {
    const content = await outputToContent([
      fileOutput("https://replicate.delivery/a.png"),
      fileOutput("https://replicate.delivery/b.mp4"),
    ]);
    expect(texts(content)).toEqual([
      "Output URL: https://replicate.delivery/a.png",
      "File type: video, video/mp4\nOutput URL: https://replicate.delivery/b.mp4",
    ]);
  });

  it("inlines only png, jpeg, gif and webp, within the size limit (review 2)", async () => {
    const png = fileOutput("https://replicate.delivery/s.png", "image/png", "png-bytes");
    const avif = fileOutput("https://replicate.delivery/s.avif", "image/avif");
    const bmp = fileOutput("https://replicate.delivery/s.bmp", "image/bmp");
    const large = fileOutput("https://replicate.delivery/l.webp", "image/webp", new Uint8Array(MAX_INLINE_IMAGE_BYTES + 1));
    const content = await outputToContent([png, avif, bmp, large], "base64");
    expect(images(content)).toEqual([
      { type: "image", data: Buffer.from("png-bytes").toString("base64"), mimeType: "image/png" },
    ]);
    expect(avif.blob).not.toHaveBeenCalled();
    expect(bmp.blob).not.toHaveBeenCalled();
    const all = texts(content).join("\n");
    expect(all).toContain("output[1] (image, image/avif) is not inlined");
    expect(all).toContain("over the 5.0 MB inline limit");
  });

  it("returns audio as a link, as before, never as an audio block (review 2)", async () => {
    const audio = fileOutput("https://replicate.delivery/a.mp3", "audio/mpeg", "mp3");
    for (const mode of ["both", "base64"] as const) {
      const content = (await outputToContent(audio, mode)) as Block[];
      expect(content.some((c) => c.type === "audio")).toBe(false);
    }
    expect(audio.blob).not.toHaveBeenCalled();
  });

  it("returns a data: URI in full with return_as url (review 4)", async () => {
    const uri = `data:image/png;base64,${"A".repeat(5000)}`;
    expect(texts(await outputToContent(fileOutput(uri), "url"))).toEqual([`Output URL: ${uri}`]);
  });

  it("uses the Content-Type when a URL has no extension (review 8)", async () => {
    const file = fileOutput("https://replicate.delivery/v/image", "image/png", "png");
    const content = await outputToContent(file, "both");
    expect(texts(content)).toEqual(["Output URL: https://replicate.delivery/v/image"]);
    expect(images(content)).toEqual([{ type: "image", data: Buffer.from("png").toString("base64"), mimeType: "image/png" }]);
  });

  it("reads no bytes with return_as url", async () => {
    const image = fileOutput("https://replicate.delivery/s.png", "image/png");
    const unknown = fileOutput("https://replicate.delivery/s", "video/mp4");
    await outputToContent([image, unknown], "url");
    expect(image.blob).not.toHaveBeenCalled();
    expect(unknown.blob).not.toHaveBeenCalled();
  });

  it("fetches a plain URL string only from Replicate's file host", async () => {
    const fetchStub = vi.fn(async () => new Response("img", { headers: { "content-type": "image/png" } }));
    vi.stubGlobal("fetch", fetchStub);
    try {
      const content = await outputToContent(
        ["https://replicate.delivery/p.png", "https://evil.example/p.png"],
        "base64"
      );
      expect(fetchStub).toHaveBeenCalledTimes(1);
      expect(images(content)).toHaveLength(1);
      expect(texts(content).join("\n")).toContain("not on Replicate's file host");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("finds files as deep as it shows them (review 7)", () => {
    let deep: unknown = fileOutput("https://replicate.delivery/deep.png");
    for (let i = 0; i < 12; i++) deep = { next: deep };
    expect(findOutputFiles(deep).map((f) => f.path)).toEqual([`output${".next".repeat(12)}`]);
    expect(describeOutput(deep).files).toHaveLength(1);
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
  // run_model only accepts allowlisted ids; the output shape is what is under test.
  const runModel = () =>
    client.callTool({ name: "run_model", arguments: { model_id: "minimax/video-01", input: {} } });

  it("a language model's token list comes back as one text block", async () => {
    replicateStub.run.mockResolvedValueOnce(["Hello", ",", " world", "!"]);
    expect((await runReplicate()).content).toEqual([{ type: "text", text: "Hello, world!" }]);

    replicateStub.run.mockResolvedValueOnce(["Hello", ",", " world", "!"]);
    expect(texts((await runModel()).content)).toEqual(["Model: minimax/video-01", "Output:\nHello, world!"]);
  });

  it("numbers, booleans and null are readable", async () => {
    replicateStub.run.mockResolvedValueOnce(0.5);
    expect(texts((await runReplicate()).content)).toEqual(["0.5"]);
    replicateStub.run.mockResolvedValueOnce(true);
    expect(texts((await runReplicate()).content)).toEqual(["true"]);
    replicateStub.run.mockResolvedValueOnce(null);
    expect(texts((await runReplicate()).content)).toEqual(["Model returned no output (null)."]);
  });

  it("a caption and an image keep the old layout (review 6)", async () => {
    replicateStub.run.mockResolvedValueOnce([
      "a red fox",
      fileOutput("https://replicate.delivery/c/fox.webp", "image/webp", "webp"),
    ]);
    const content = (await runReplicate("both")).content as Block[];
    expect(content).toEqual([
      { type: "text", text: "a red fox" },
      { type: "text", text: "Output URL: https://replicate.delivery/c/fox.webp" },
      { type: "image", data: Buffer.from("webp").toString("base64"), mimeType: "image/webp" },
    ]);
  });

  it("nested files keep their links, are listed with paths and saved with them (review 7)", async () => {
    CONFIG.outputDir = dir;
    const output = () => ({
      video: fileOutput("https://replicate.delivery/n/clip", "video/mp4", "mp4"),
      poster: fileOutput("https://replicate.delivery/n/poster.png", "image/png", "png"),
      score: 0.9,
    });
    const first = output();
    const posterBlob = first.poster.blob; // readOnce swaps blob() for a cached one
    replicateStub.run.mockResolvedValueOnce(first);
    const result = await runReplicate("both");
    const t = texts(result.content);
    expect(t[0]).toContain('"video": "https://replicate.delivery/n/clip"');
    expect(t[0]).toContain('"score": 0.9');
    // The video URL has no extension; its type comes from the Content-Type saving read.
    expect(t[1]).toBe(
      "Files in output:\n" +
        "- output.video (video, video/mp4): https://replicate.delivery/n/clip\n" +
        "- output.poster (image, image/png): https://replicate.delivery/n/poster.png"
    );
    expect(images(result.content)[0]?.data).toBe(Buffer.from("png").toString("base64"));
    expect(posterBlob).toHaveBeenCalledTimes(1);
    const saved = t.at(-1)!.split("\n");
    expect(saved).toHaveLength(2);
    expect(saved[0]).toMatch(/^Saved to: .+\.mp4 \(output\.video\)$/);
    expect(saved[1]).toMatch(/^Saved to: .+\.png \(output\.poster\)$/);

    replicateStub.run.mockResolvedValueOnce(output());
    const run = texts((await runModel()).content);
    expect(run[1]).toBe(
      "Output URLs:\n" +
        "output.video (video, video/mp4): https://replicate.delivery/n/clip\n" +
        "output.poster (image, image/png): https://replicate.delivery/n/poster.png"
    );
    expect(run.at(-1)).toContain('"video": "https://replicate.delivery/n/clip"');
    expect((await readdir(dir)).map((f) => f.split(".").pop()).sort()).toEqual(["mp4", "mp4", "png", "png"]);
  });

  it("saves a file nested deeper than the old 8-level walk reached (review 7)", async () => {
    CONFIG.outputDir = dir;
    let deep: unknown = fileOutput("https://replicate.delivery/d/x.png", "image/png");
    for (let i = 0; i < 10; i++) deep = { n: deep };
    replicateStub.run.mockResolvedValueOnce(deep);
    const t = texts((await runReplicate()).content);
    expect(t.at(-1)).toMatch(/^Saved to: .+\.png \(output(\.n){10}\)$/);
    expect(await readdir(dir)).toHaveLength(1);
  });

  it("names the type of a single non-image file", async () => {
    replicateStub.run.mockResolvedValueOnce(fileOutput("https://replicate.delivery/m/song.flac", "audio/flac"));
    expect(texts((await runReplicate()).content)).toEqual([
      "File type: audio, audio/flac\nOutput URL: https://replicate.delivery/m/song.flac",
    ]);
    replicateStub.run.mockResolvedValueOnce(fileOutput("https://replicate.delivery/m/mesh.glb"));
    expect(texts((await runModel()).content)[1]).toBe(
      "Output URLs:\n3D model, model/gltf-binary: https://replicate.delivery/m/mesh.glb"
    );
  });
});
