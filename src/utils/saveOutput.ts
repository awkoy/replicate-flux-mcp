import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { FileOutput } from "replicate";
import { CONFIG } from "../config/index.js";

/**
 * Optional saving of generated files to REPLICATE_OUTPUT_DIR.
 *
 * Replicate's output URLs expire after an hour, so with the directory set every
 * file a generation tool returns is also written to local disk. File names are
 * made here only (timestamp, tool name, random id, extension from a fixed
 * list); nothing from the prompt, the arguments or the model output becomes a
 * path component. Saving never fails the tool call: the generation is already
 * billed, so a disk error becomes one line in the result instead.
 */

export type SavedFile = { path?: string; error?: string };

type SaveOptions = {
  /** Known output format ("webp", "png", "svg", ...), preferred for the extension. */
  format?: string;
  /** Bytes the tool already has (e.g. fetched SVG markup); skips the download. */
  data?: string | Uint8Array;
};

const EXT_BY_MIME: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif",
  "image/svg+xml": "svg",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/flac": "flac",
  "audio/ogg": "ogg",
  "application/json": "json",
  "application/zip": "zip",
  "model/gltf-binary": "glb",
  "text/plain": "txt",
};

const isFileOutput = (x: unknown): x is FileOutput =>
  typeof x === "object" &&
  x !== null &&
  typeof (x as FileOutput).url === "function" &&
  typeof (x as FileOutput).blob === "function";

const blobs = new WeakMap<object, Promise<Blob>>();

/**
 * A FileOutput is a one-shot stream: the second blob() call returns nothing.
 * Read it once and make later blob() calls on the same object (outputToBase64,
 * run_replicate_model's SVG branch) return the same bytes, so saving never
 * downloads a file twice or leaves the inline image empty.
 */
function readOnce(output: FileOutput): Promise<Blob> {
  let blob = blobs.get(output);
  if (!blob) {
    blob = output.blob();
    blobs.set(output, blob);
    const cached = blob;
    (output as { blob: () => Promise<Blob> }).blob = () => cached;
  }
  return blob;
}

/**
 * Only Replicate's own file hosts (and inline data: URIs) are downloaded, the
 * same unauthenticated fetch the replicate client does for FileOutput.blob();
 * the API token is never sent anywhere new.
 */
function isReplicateFileUrl(url: URL): boolean {
  if (url.protocol === "data:") return true;
  return (
    url.protocol === "https:" &&
    (url.hostname === "replicate.delivery" ||
      url.hostname.endsWith(".replicate.delivery"))
  );
}

function safeExt(ext: string | undefined): string | undefined {
  const lower = ext?.toLowerCase();
  if (lower === "jpeg") return "jpg";
  return lower && /^[a-z0-9]{1,5}$/.test(lower) ? lower : undefined;
}

function pickExtension(url: URL, mime: string, format?: string): string {
  const fromFormat = safeExt(format);
  if (fromFormat) return fromFormat;
  const fromMime = EXT_BY_MIME[mime.split(";")[0].trim().toLowerCase()];
  if (fromMime) return fromMime;
  if (url.protocol === "https:") {
    const fromUrl = safeExt(/\.([^./]+)$/.exec(url.pathname)?.[1]);
    if (fromUrl) return fromUrl;
  }
  return "bin";
}

function fileName(tool: string, ext: string): string {
  const stamp = new Date().toISOString().replace(/[-:.]/g, "");
  const safeTool = tool.replace(/[^a-z0-9_]/gi, "") || "output";
  return `${stamp}-${safeTool}-${randomBytes(4).toString("hex")}.${ext}`;
}

/** Writes bytes under `dir` with a fresh name, never overwriting a file. */
export async function writeUnique(
  dir: string,
  tool: string,
  ext: string,
  bytes: Uint8Array
): Promise<string> {
  await mkdir(dir, { recursive: true });
  for (let attempt = 0; ; attempt++) {
    const name = fileName(tool, ext);
    const target = join(dir, name);
    if (dirname(target) !== dir || basename(target) !== name) {
      throw new Error("refusing to write outside the output directory");
    }
    try {
      await writeFile(target, bytes, { flag: "wx" });
      return target;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST" || attempt >= 4) {
        throw error;
      }
    }
  }
}

/**
 * Saves one FileOutput. Returns undefined when saving is off (or the value is
 * not a file), otherwise the saved path or why it was not saved.
 */
export async function saveOutput(
  output: unknown,
  tool: string,
  options: SaveOptions = {}
): Promise<SavedFile | undefined> {
  const dir = CONFIG.outputDir;
  if (!dir || !isFileOutput(output)) return undefined;
  try {
    const url = new URL(String(output.url()));
    let bytes: Uint8Array;
    let mime = "";
    if (options.data !== undefined) {
      bytes =
        typeof options.data === "string"
          ? Buffer.from(options.data, "utf8")
          : options.data;
    } else {
      if (!isReplicateFileUrl(url)) {
        return { error: `not a Replicate file URL (${url.hostname})` };
      }
      const blob = await readOnce(output);
      bytes = new Uint8Array(await blob.arrayBuffer());
      mime = blob.type;
    }
    const ext = pickExtension(url, mime, options.format);
    return { path: await writeUnique(dir, tool, ext, bytes) };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

/** Saves every FileOutput inside a raw model output (value, array or object). */
export async function saveOutputs(
  output: unknown,
  tool: string
): Promise<SavedFile[]> {
  if (!CONFIG.outputDir) return [];
  const files: FileOutput[] = [];
  const walk = (value: unknown, depth: number) => {
    if (depth > 8) return;
    if (isFileOutput(value)) files.push(value);
    else if (Array.isArray(value)) value.forEach((v) => walk(v, depth + 1));
    else if (value && typeof value === "object") {
      Object.values(value).forEach((v) => walk(v, depth + 1));
    }
  };
  walk(output, 0);
  const saved = await Promise.all(files.map((f) => saveOutput(f, tool)));
  return saved.filter((s): s is SavedFile => s !== undefined);
}

function describe(saved: SavedFile): string {
  return saved.path
    ? `Saved to: ${saved.path}`
    : `Not saved to REPLICATE_OUTPUT_DIR: ${saved.error}. Download it from the URL, which expires about an hour after generation.`;
}

/** Zero or one text content item describing what was saved; spread it into `content`. */
export function savedContent(
  saved: SavedFile | SavedFile[] | undefined
): { type: "text"; text: string }[] {
  const list = saved === undefined ? [] : Array.isArray(saved) ? saved : [saved];
  if (list.length === 0) return [];
  return [{ type: "text", text: list.map(describe).join("\n") }];
}

/** `{ saved_path }` for structuredContent when a file was saved, else `{}`. */
export function savedField(saved: SavedFile | undefined): { saved_path?: string } {
  return saved?.path ? { saved_path: saved.path } : {};
}
