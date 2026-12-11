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
 * `describeOutput` is pure: it reads no bytes and makes no requests.
 * `outputToContent` builds the tool result and may read file bytes for
 * inline images and audio, within the size limits below.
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
  /** The file's URL as Replicate returned it (data: URIs included). */
  url: string;
  /** MIME type from the URL's extension or data: header; octet-stream when unknown. */
  mimeType: string;
  kind: OutputFileKind;
  /** The FileOutput object, when the client made one; absent for a plain URL string. */
  source?: unknown;
};

export type OutputDescription = {
  /** How the output was read; decides the layout of the result. */
  shape:
    | "empty"
    | "text"
    | "primitive"
    | "file"
    | "files"
    | "structured";
  /** Readable text: the string, joined text fragments, or a number/boolean/null. */
  text?: string;
  /** JSON of a structured output with every file replaced by its URL string. */
  json?: string;
  /** Every file found, depth-first, in output order. */
  files: OutputFile[];
};

/** Inline images (and SVG markup) larger than this are returned as a link only. */
export const MAX_INLINE_IMAGE_BYTES = 5 * 1024 * 1024;
/** Inline audio larger than this is returned as a link only. */
export const MAX_INLINE_AUDIO_BYTES = 5 * 1024 * 1024;

const MAX_DEPTH = 16;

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

const OCTET = "application/octet-stream";

/** Duck-typed FileOutput: the replicate client's class is not exported. */
export const isFileOutput = (x: unknown): x is { url(): unknown; blob(): Promise<Blob> } =>
  typeof x === "object" &&
  x !== null &&
  typeof (x as { url?: unknown }).url === "function" &&
  typeof (x as { blob?: unknown }).blob === "function";

/** The same test the replicate client uses to turn a string into a FileOutput. */
const isUrlString = (x: unknown): x is string =>
  typeof x === "string" &&
  (x.startsWith("https:") || x.startsWith("http:") || x.startsWith("data:"));

/** URL of a FileOutput as Replicate sent it (url() normalises and throws on junk). */
function fileOutputUrl(file: { url(): unknown }): string {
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
  let pathname = url;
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

/** A data: URI can be megabytes; never print one in full. */
export function displayUrl(url: string): string {
  if (!url.startsWith("data:") || url.length <= 120) return url;
  const comma = url.indexOf(",");
  const header = comma > 0 ? url.slice(0, comma) : url.slice(0, 40);
  return `${header},… (${formatBytes(url.length - comma - 1)} inline data)`;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

const describeType = (f: OutputFile) =>
  f.mimeType === OCTET ? "file, unknown type" : `${f.kind}, ${f.mimeType}`;

/** One line naming a file, its type and (for nested outputs) where it was. */
export function fileLine(file: OutputFile, withPath = true): string {
  const where = withPath ? `${file.path}: ` : "";
  return `${where}${displayUrl(file.url)} (${describeType(file)})`;
}

/**
 * True when an array of strings looks like streamed text fragments, which
 * Replicate's docs join with `output.join("")`: language models stream tokens
 * that start or end with whitespace (" world", "\n"). A list of labels or
 * captions ("cat", "a dog on a mat") has no such edges, so it is joined with
 * newlines instead: one readable block either way, and neither case is mangled
 * into "catdog" or into one line per token.
 */
function looksLikeFragments(items: string[]): boolean {
  return items.some((s, i) => (i > 0 && /^\s/.test(s)) || /\s$/.test(s));
}

const pathKey = (path: string, key: string) =>
  /^[A-Za-z_$][\w$]*$/.test(key) ? `${path}.${key}` : `${path}[${JSON.stringify(key)}]`;

/** Collects files and builds a JSON-safe copy with every file replaced by its URL. */
function walk(value: unknown, path: string, files: OutputFile[], depth: number): unknown {
  if (isFileOutput(value)) {
    const url = fileOutputUrl(value);
    const mimeType = mimeFromUrl(url);
    files.push({ path, url, mimeType, kind: kindOf(mimeType), source: value });
    return displayUrl(url);
  }
  if (isUrlString(value)) {
    const mimeType = mimeFromUrl(value);
    files.push({ path, url: value, mimeType, kind: kindOf(mimeType) });
    return displayUrl(value);
  }
  if (depth > MAX_DEPTH) return "[nested too deep]";
  if (Array.isArray(value)) {
    return value.map((v, i) => walk(v, `${path}[${i}]`, files, depth + 1));
  }
  if (value instanceof Uint8Array) return `[${formatBytes(value.byteLength)} binary]`;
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

function primitiveText(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (typeof value === "number" && !Number.isFinite(value)) return String(value);
  return typeof value === "string" ? value : JSON.stringify(value);
}

/** Reads the shape of a model output. Pure: no bytes are read. */
export function describeOutput(output: unknown): OutputDescription {
  if (output === undefined || output === null) {
    return { shape: "empty", text: primitiveText(output), files: [] };
  }
  if (typeof output === "number" || typeof output === "boolean" || typeof output === "bigint") {
    return { shape: "primitive", text: String(output), files: [] };
  }
  if (typeof output === "string" && !isUrlString(output)) {
    return { shape: "text", text: output, files: [] };
  }

  if (Array.isArray(output)) {
    if (output.length === 0) return { shape: "empty", text: "[]", files: [] };
    if (output.every((x) => typeof x === "string" || isFileOutput(x))) {
      const textual = output.filter(
        (x): x is string => typeof x === "string" && !isUrlString(x)
      );
      const fragments = looksLikeFragments(textual);
      // Plain text items only; or streamed fragments with a stray token that
      // began with "https:" and so became a FileOutput, kept verbatim.
      if (textual.length === output.length || (textual.length > 0 && fragments)) {
        const parts = output.map((x) => (typeof x === "string" ? x : fileOutputUrl(x)));
        return { shape: "text", text: parts.join(fragments ? "" : "\n"), files: [] };
      }
    }
  }

  const files: OutputFile[] = [];
  const copy = walk(output, "output", files, 0);

  if (files.length === 1 && files[0].path === "output") {
    return { shape: "file", files };
  }
  if (
    Array.isArray(output) &&
    files.length === output.length &&
    files.every((f, i) => f.path === `output[${i}]`)
  ) {
    return { shape: "files", files };
  }
  return { shape: "structured", json: toJson(copy), files };
}

function toJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2) ?? "null";
  } catch {
    return String(value);
  }
}

/**
 * Plain-text form for tools that return text only (run_model): file lines
 * and the readable text, without reading any bytes.
 */
export function outputToText(output: unknown): { urls: string[]; text: string } {
  const d = describeOutput(output);
  const nested = d.shape === "structured";
  return {
    urls: d.files.map((f) => fileLine(f, nested)),
    // An empty list keeps the tool's own "no output" message.
    text: Array.isArray(output) && output.length === 0 ? "" : d.text ?? d.json ?? "",
  };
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
 * Bytes of a file. A FileOutput's blob() is reused (saveOutput.ts makes repeat
 * calls return the same bytes); a plain URL string is fetched only from
 * Replicate's file hosts, without the API token, as the replicate client does.
 */
async function readBytes(file: OutputFile): Promise<Blob | undefined> {
  if (isFileOutput(file.source)) return file.source.blob();
  if (!isFetchable(file.url)) return undefined;
  const response = await fetch(file.url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.blob();
}

export type ReturnAs = "url" | "base64" | "both";

type Content = CallToolResult["content"];

/**
 * Tool result content for any output shape. File bytes are read only for an
 * inline image, SVG or audio file, and only when `returnAs` asks for inline data.
 */
export async function outputToContent(
  output: unknown,
  returnAs: ReturnAs = "url"
): Promise<Content> {
  const d = describeOutput(output);
  const content: Content = [];

  if (d.shape === "empty") {
    content.push({ type: "text", text: `Model returned no output (${d.text}).` });
    return content;
  }
  if (d.text !== undefined) content.push({ type: "text", text: d.text });
  if (d.json !== undefined) {
    content.push({
      type: "text",
      text: `Output (JSON; files are given as their URLs):\n${d.json}`,
    });
    if (d.files.length > 0) {
      content.push({
        type: "text",
        text: `Files in output:\n${d.files.map((f) => `- ${fileLine(f)}`).join("\n")}`,
      });
    }
  }

  const inline = returnAs !== "url";
  for (const file of d.files) {
    if (d.shape !== "structured" && returnAs !== "base64") {
      content.push({ type: "text", text: `Output URL: ${fileLine(file, false)}` });
    }
    if (!inline) continue;
    content.push(...(await inlineFile(file, returnAs)));
  }
  return content;
}

async function inlineFile(file: OutputFile, returnAs: ReturnAs): Promise<Content> {
  const isSvg = file.mimeType === "image/svg+xml";
  const isImage = file.kind === "image";
  const isAudio = file.kind === "audio";
  const link = displayUrl(file.url);
  if (!isImage && !isAudio) {
    return returnAs === "base64"
      ? [{ type: "text", text: `${file.path} is a ${describeType(file)}, not inlined; download it from ${link}` }]
      : [];
  }
  const limit = isAudio ? MAX_INLINE_AUDIO_BYTES : MAX_INLINE_IMAGE_BYTES;
  let blob: Blob | undefined;
  try {
    blob = await readBytes(file);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return [{ type: "text", text: `Could not read ${file.path} for inline display (${reason}); use ${link}` }];
  }
  if (!blob) {
    return [{ type: "text", text: `${file.path} is not on Replicate's file host, so it is not inlined; use ${link}` }];
  }
  if (blob.size > limit) {
    return [{
      type: "text",
      text: `${file.path} (${describeType(file)}, ${formatBytes(blob.size)}) is over the ${formatBytes(limit)} inline limit; use ${link}`,
    }];
  }
  if (isSvg) return [{ type: "text", text: await blob.text() }];
  const data = Buffer.from(await blob.arrayBuffer()).toString("base64");
  return [{ type: isAudio ? "audio" : "image", data, mimeType: file.mimeType }];
}
