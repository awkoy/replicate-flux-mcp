import type { CallToolResult } from "@modelcontextprotocol/server";

/**
 * Turns a raw Replicate model output, of any shape, into MCP content.
 *
 * What the replicate client hands back from `run()` (lib/util.js `transform`,
 * index.js `run`): the prediction's JSON output, walked recursively through
 * arrays and plain objects, with every string that starts with "https:" or
 * "data:" replaced by a FileOutput (a ReadableStream with url() and blob()).
 * Everything else (other strings, numbers, booleans, null) is left as is.
 * A FileOutput serialises to `{}` with JSON.stringify, so files nested in an
 * object lose their link unless they are replaced first; that is done here.
 *
 * `describeOutput` and `findOutputFiles` are pure: no bytes, no requests.
 * `outputToContent` / `outputToText` build the tool result; the first may read
 * file bytes for inline images, within MAX_INLINE_IMAGE_BYTES.
 */

export type OutputFileKind =
  | "image"
  | "video"
  | "audio"
  | "3D model"
  | "document"
  | "text"
  | "archive"
  | "file";

export type OutputFile = {
  /** Where the file sits in the output: "output", "output[1]", "output.video". */
  path: string;
  /** The file's URL exactly as Replicate returned it (data: URIs included). */
  url: string;
  /** From the URL's extension or data: header; octet-stream when unknown. */
  mimeType: string;
  kind: OutputFileKind;
  /** The FileOutput object, when the client made one; absent for a plain URL string. */
  source?: unknown;
};

export type ListItem = { text: string } | { file: OutputFile };

export type OutputDescription = {
  /**
   * empty: null / undefined / []. text: a string or joined text fragments.
   * primitive: number or boolean. list: a single file, or a flat array of
   * strings, files and primitives, shown item by item. structured: anything
   * with objects in it, shown as JSON.
   */
  shape: "empty" | "text" | "primitive" | "list" | "structured";
  text?: string;
  /** For "list": the items in output order. */
  items?: ListItem[];
  /** For "structured": JSON with every file replaced by its URL string. */
  json?: string;
  /** Every file found, depth-first, in output order. */
  files: OutputFile[];
};

export type DescribeOptions = {
  /**
   * Whether an array of strings is one text streamed in pieces (true) or a
   * list (false), as the model's OpenAPI schema says; see
   * concatenateFromSchema. Undefined when the schema is not at hand.
   */
  concatenate?: boolean;
};

/** Inline images (and SVG markup) larger than this are returned as a link only. */
export const MAX_INLINE_IMAGE_BYTES = 5 * 1024 * 1024;

/** Image types MCP clients reliably accept in an image block. */
const INLINE_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

/** Shared by display and by saveOutputs, so every file shown is also saved. */
export const MAX_OUTPUT_DEPTH = 16;

const OCTET = "application/octet-stream";

const MIME_BY_EXTENSION: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  avif: "image/avif",
  bmp: "image/bmp",
  svg: "image/svg+xml",
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  flac: "audio/flac",
  ogg: "audio/ogg",
  m4a: "audio/mp4",
  aac: "audio/aac",
  glb: "model/gltf-binary",
  gltf: "model/gltf+json",
  obj: "model/obj",
  ply: "model/ply",
  pdf: "application/pdf",
  json: "application/json",
  txt: "text/plain",
  zip: "application/zip",
};

type FileOutputLike = { url(): unknown; blob(): Promise<Blob> };

/** Duck-typed FileOutput: the replicate client's class is not exported. */
export const isFileOutput = (x: unknown): x is FileOutputLike =>
  typeof x === "object" &&
  x !== null &&
  typeof (x as { url?: unknown }).url === "function" &&
  typeof (x as { blob?: unknown }).blob === "function";

/**
 * The client's own test for a file (index.js run): "https:" or "data:". Such a
 * string arrives as a FileOutput from run(), or as a plain string from the
 * predictions API; "http:" and anything else stays text.
 */
const isUrlString = (x: unknown): x is string =>
  typeof x === "string" && (x.startsWith("https:") || x.startsWith("data:"));

const blobs = new WeakMap<object, Promise<Blob>>();

/**
 * A FileOutput is a one-shot stream: the second blob() call returns nothing.
 * Read it once and make later blob() calls on the same object (outputToBase64,
 * inline images here) return the same bytes, so saving never downloads a file
 * twice or leaves the inline image empty.
 */
export function readOnce(output: FileOutputLike): Promise<Blob> {
  let blob = blobs.get(output);
  if (!blob) {
    blob = output.blob();
    blobs.set(output, blob);
    const cached = blob;
    (output as { blob: () => Promise<Blob> }).blob = () => cached;
  }
  return blob;
}

/** URL of a FileOutput as Replicate sent it (url() normalises and throws on junk). */
function fileOutputUrl(file: FileOutputLike): string {
  const raw = String(file);
  if (isUrlString(raw)) return raw;
  try {
    return String(file.url());
  } catch {
    return raw;
  }
}

export function mimeFromUrl(url: string): string {
  if (url.startsWith("data:")) {
    const header = /^data:([^;,]*)/.exec(url)?.[1]?.trim().toLowerCase();
    return header || OCTET;
  }
  let pathname: string;
  try {
    pathname = new URL(url).pathname;
  } catch {
    pathname = url.split(/[?#]/)[0];
  }
  const ext = /\.([a-z0-9]+)$/i.exec(pathname)?.[1]?.toLowerCase();
  return (ext && MIME_BY_EXTENSION[ext]) || OCTET;
}

export function kindOf(mimeType: string): OutputFileKind {
  const mime = mimeType.toLowerCase();
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  if (mime.startsWith("model/")) return "3D model";
  if (mime === "application/pdf") return "document";
  if (mime === "application/zip") return "archive";
  if (mime.startsWith("text/") || mime === "application/json") return "text";
  return "file";
}

const typeLabel = (f: OutputFile) =>
  f.mimeType === OCTET ? "unknown type" : `${f.kind}, ${f.mimeType}`;

const pathKey = (path: string, key: string) =>
  /^[A-Za-z_$][\w$]*$/.test(key) ? `${path}.${key}` : `${path}[${JSON.stringify(key)}]`;

function makeFile(value: unknown, path: string): OutputFile | undefined {
  const url = isFileOutput(value) ? fileOutputUrl(value) : isUrlString(value) ? value : undefined;
  if (url === undefined) return undefined;
  const mimeType = mimeFromUrl(url);
  return {
    path,
    url,
    mimeType,
    kind: kindOf(mimeType),
    ...(isFileOutput(value) ? { source: value } : {}),
  };
}

/** Collects files and builds a JSON-safe copy with every file replaced by its URL. */
function walk(value: unknown, path: string, files: OutputFile[], depth: number): unknown {
  const file = makeFile(value, path);
  if (file) {
    files.push(file);
    return file.url;
  }
  if (depth >= MAX_OUTPUT_DEPTH) return "[nested too deep]";
  if (Array.isArray(value)) {
    return value.map((v, i) => walk(v, `${path}[${i}]`, files, depth + 1));
  }
  if (value instanceof Uint8Array) return `[${value.byteLength} bytes]`;
  if (value && typeof value === "object") {
    const copy: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      copy[k] = walk(v, pathKey(path, k), files, depth + 1);
    }
    return copy;
  }
  if (typeof value === "bigint") return value.toString();
  if (value === undefined) return null;
  return value;
}

/** Every file in an output, with its path; the walk saveOutputs uses too. */
export function findOutputFiles(output: unknown): OutputFile[] {
  const files: OutputFile[] = [];
  walk(output, "output", files, 0);
  return files;
}

/**
 * Reads the output schema of a model version (`openapi_schema` from
 * models.get / versions.get): language models declare their output as an
 * array of strings with `x-cog-array-type: iterator` and
 * `x-cog-array-display: concatenate`. Returns undefined when the schema
 * says nothing about it.
 */
export function concatenateFromSchema(openapiSchema: unknown): boolean | undefined {
  const output = (openapiSchema as {
    components?: { schemas?: { Output?: Record<string, unknown> } };
  })?.components?.schemas?.Output;
  if (!output || output.type !== "array") return undefined;
  if (output["x-cog-array-display"] === "concatenate") return true;
  const items = output.items as { type?: unknown; format?: unknown } | undefined;
  if (items?.type !== "string" || items.format === "uri") return false;
  return output["x-cog-array-type"] === "iterator";
}

/**
 * Without a schema, an array of strings is joined with "" unless it is plainly
 * a list: two or more items, none empty, none with whitespace at its edges,
 * each with whitespace inside (captions, sentences). Streamed text pieces fail
 * that test ("Yes" + ".", "你好" + "，", " world"), so they join seamlessly;
 * single-word labels ("cat", "dog") do join, which the schema hint fixes.
 */
function looksLikeList(items: string[]): boolean {
  return (
    items.length >= 2 &&
    items.every((s) => s.length > 0 && s === s.trim() && /\s/.test(s))
  );
}

const isScalar = (x: unknown) =>
  x === null || ["string", "number", "boolean", "bigint"].includes(typeof x);

function scalarText(x: unknown): string {
  return typeof x === "string" ? x : x === null ? "null" : String(x);
}

/** Reads the shape of a model output. Pure: no bytes are read. */
export function describeOutput(
  output: unknown,
  options: DescribeOptions = {}
): OutputDescription {
  if (output === undefined || output === null) {
    return { shape: "empty", text: "null", files: [] };
  }
  if (typeof output === "number" || typeof output === "boolean" || typeof output === "bigint") {
    return { shape: "primitive", text: String(output), files: [] };
  }
  if (typeof output === "string" && !isUrlString(output)) {
    return { shape: "text", text: output, files: [] };
  }
  const single = makeFile(output, "output");
  if (single) return { shape: "list", items: [{ file: single }], files: [single] };

  if (Array.isArray(output)) {
    if (output.length === 0) return { shape: "empty", text: "[]", files: [] };

    const allText = output.every((x) => typeof x === "string" && !isUrlString(x));
    // Streamed text: plain strings, or (with the schema saying so) strings with
    // a stray piece that began with "https:" and so became a file; kept verbatim.
    const streamed =
      options.concatenate === true &&
      output.every((x) => typeof x === "string" || isFileOutput(x));
    if (allText || streamed) {
      const parts = output.map((x) => (isFileOutput(x) ? fileOutputUrl(x) : (x as string)));
      const asList = options.concatenate === undefined ? looksLikeList(parts) : !options.concatenate;
      return { shape: "text", text: parts.join(asList ? "\n" : ""), files: [] };
    }

    if (output.every((x) => isScalar(x) || isFileOutput(x))) {
      const items: ListItem[] = [];
      const files: OutputFile[] = [];
      output.forEach((x, i) => {
        const file = makeFile(x, `output[${i}]`);
        if (file) {
          files.push(file);
          items.push({ file });
        } else {
          items.push({ text: scalarText(x) });
        }
      });
      return { shape: "list", items, files };
    }
  }

  const files: OutputFile[] = [];
  const copy = walk(output, "output", files, 0);
  return { shape: "structured", json: toJson(copy), files };
}

function toJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2) ?? "null";
  } catch {
    return String(value);
  }
}

/** Replicate's own file hosts and data: URIs; nothing else is fetched. */
function isFetchable(url: string): boolean {
  if (url.startsWith("data:")) return true;
  try {
    const u = new URL(url);
    return (
      u.protocol === "https:" &&
      (u.hostname === "replicate.delivery" || u.hostname.endsWith(".replicate.delivery"))
    );
  } catch {
    return false;
  }
}

/**
 * Bytes of a file. A FileOutput is read once (see readOnce); a plain URL
 * string is fetched only from Replicate's file hosts, without the API token,
 * as the replicate client does.
 */
async function readBytes(file: OutputFile): Promise<Blob | undefined> {
  if (isFileOutput(file.source)) return readOnce(file.source);
  if (!isFetchable(file.url)) return undefined;
  const response = await fetch(file.url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.blob();
}

function withBlobType(file: OutputFile, blob: Blob): OutputFile {
  const type = blob.type.split(";")[0].trim().toLowerCase();
  if (!type || type === OCTET || type === "binary/octet-stream") return file;
  return { ...file, mimeType: type, kind: kindOf(type) };
}

/**
 * Uses the Content-Type the client recorded when the bytes were already read
 * (e.g. by saveOutputs); with `download`, reads a file whose URL has no known
 * extension to learn its type.
 */
async function refineType(file: OutputFile, download: boolean): Promise<OutputFile> {
  const cached = isFileOutput(file.source) ? blobs.get(file.source) : undefined;
  try {
    if (cached) return withBlobType(file, await cached);
    if (download && file.mimeType === OCTET) {
      const blob = await readBytes(file);
      if (blob) return withBlobType(file, blob);
    }
  } catch {
    // Type stays as guessed; the inline step reports a read failure itself.
  }
  return file;
}

/** "Output URL: <url>" for an image; other files get their type on the line above. */
function urlText(file: OutputFile): string {
  return file.kind === "image"
    ? `Output URL: ${file.url}`
    : `File type: ${typeLabel(file)}\nOutput URL: ${file.url}`;
}

/** One line per file with its path and type; the URL ends the line. */
const nestedLine = (f: OutputFile) => `${f.path} (${typeLabel(f)}): ${f.url}`;

export type ReturnAs = "url" | "base64" | "both";

type Content = CallToolResult["content"];

/**
 * Tool result content for any output shape. File bytes are read only for an
 * inline image (png, jpeg, gif, webp, or SVG markup), or to learn the type of
 * a file without an extension, and only when `returnAs` asks for inline data.
 */
export async function outputToContent(
  output: unknown,
  returnAs: ReturnAs = "url",
  options: DescribeOptions = {}
): Promise<Content> {
  const d = describeOutput(output, options);
  const inline = returnAs !== "url";
  const content: Content = [];

  if (d.shape === "empty") {
    content.push({ type: "text", text: `Model returned no output (${d.text}).` });
    return content;
  }
  if (d.shape === "text" || d.shape === "primitive") {
    content.push({ type: "text", text: d.text ?? "" });
    return content;
  }
  if (d.shape === "list") {
    for (const item of d.items ?? []) {
      if ("text" in item) {
        content.push({ type: "text", text: item.text });
        continue;
      }
      const file = await refineType(item.file, inline);
      if (returnAs !== "base64") content.push({ type: "text", text: urlText(file) });
      if (inline) content.push(...(await inlineFile(file, returnAs)));
    }
    return content;
  }

  const files = await Promise.all(d.files.map((f) => refineType(f, inline)));
  content.push({
    type: "text",
    text: `Output (JSON; files are given as their URLs):\n${d.json}`,
  });
  if (files.length > 0) {
    content.push({
      type: "text",
      text: `Files in output:\n${files.map((f) => `- ${nestedLine(f)}`).join("\n")}`,
    });
  }
  if (inline) {
    for (const file of files) content.push(...(await inlineFile(file, returnAs)));
  }
  return content;
}

/**
 * Text form for run_model, which returns text only: one line per file and the
 * readable text. Reads no bytes; uses a Content-Type already read by saving.
 */
export async function outputToText(
  output: unknown,
  options: DescribeOptions = {}
): Promise<{ urls: string[]; text: string }> {
  const d = describeOutput(output, options);
  const files = await Promise.all(d.files.map((f) => refineType(f, false)));
  const urls =
    d.shape === "structured"
      ? files.map(nestedLine)
      : files.map((f) => (f.kind === "image" ? f.url : `${typeLabel(f)}: ${f.url}`));
  let text = "";
  if (d.shape === "list") {
    text = (d.items ?? []).flatMap((i) => ("text" in i ? [i.text] : [])).join("\n");
  } else if (d.shape === "structured") {
    text = d.json ?? "";
  } else if (!(Array.isArray(output) && output.length === 0)) {
    // An empty list keeps the tool's own "no output" message.
    text = d.text ?? "";
  }
  return { urls, text };
}

async function inlineFile(file: OutputFile, returnAs: ReturnAs): Promise<Content> {
  const isSvg = file.mimeType === "image/svg+xml";
  if (!isSvg && !INLINE_IMAGE_TYPES.has(file.mimeType)) {
    return returnAs === "base64"
      ? [{ type: "text", text: `${file.path} (${typeLabel(file)}) is not inlined; download it from: ${file.url}` }]
      : [];
  }
  let blob: Blob | undefined;
  try {
    blob = await readBytes(file);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return [{ type: "text", text: `Could not read ${file.path} for inline display (${reason}); URL: ${file.url}` }];
  }
  if (!blob) {
    return [{ type: "text", text: `${file.path} is not on Replicate's file host, so it is not inlined; URL: ${file.url}` }];
  }
  if (blob.size > MAX_INLINE_IMAGE_BYTES) {
    const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`;
    return [{
      type: "text",
      text: `${file.path} (${typeLabel(file)}, ${mb(blob.size)}) is over the ${mb(MAX_INLINE_IMAGE_BYTES)} inline limit; URL: ${file.url}`,
    }];
  }
  if (isSvg) return [{ type: "text", text: await blob.text() }];
  const data = Buffer.from(await blob.arrayBuffer()).toString("base64");
  return [{ type: "image", data, mimeType: file.mimeType }];
}
