import { constants } from "node:fs";
import { open, realpath, stat } from "node:fs/promises";
import { basename, extname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { CONFIG } from "../config/index.js";

/**
 * Local input files.
 *
 * A model input value that is exactly a `file://` string names a file on the
 * machine running this server. It is read and replaced with a `File` (a Blob),
 * which the replicate client uploads to Replicate's file API in
 * `predictions.create` (and so in `run`) before the prediction starts; it
 * walks arrays and plain objects, so nested values work too.
 *
 * Why an explicit `file://` marker: model inputs are free text, and a prompt
 * such as "/imagine a cat" or "./notes" must never be mistaken for a path.
 * Only a whole value that starts with `file://` is treated as a file; every
 * other string (prompts, https:// and data: URLs) passes through untouched.
 *
 * This lets the language model send a local file to a third-party service, so
 * it is off unless REPLICATE_INPUT_DIR names a sandbox directory, and only
 * regular files inside that directory (after resolving symlinks and `..`)
 * can be read, up to REPLICATE_INPUT_MAX_MB each. File contents are never
 * logged or echoed.
 */

export const FILE_MARKER = "file://";

/** Hard ceiling: the replicate client's file upload limit is 100 MiB. */
export const MAX_INPUT_BYTES_CEILING = 100 * 1024 * 1024;

/** Error that carries a `Fix:` hint; toToolError passes `fix` through. */
export class LocalFileError extends Error {
  constructor(message: string, readonly fix: string) {
    super(message);
    this.name = "LocalFileError";
  }
}

const MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".bmp": "image/bmp",
  ".tif": "image/tiff",
  ".tiff": "image/tiff",
  ".heic": "image/heic",
  ".avif": "image/avif",
  ".svg": "image/svg+xml",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".flac": "audio/flac",
  ".ogg": "audio/ogg",
  ".m4a": "audio/mp4",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".pdf": "application/pdf",
  ".txt": "text/plain",
  ".json": "application/json",
  ".csv": "text/csv",
  ".zip": "application/zip",
};

export const isLocalFileRef = (value: unknown): value is string =>
  typeof value === "string" && value.startsWith(FILE_MARKER);

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== "object" || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

const isInside = (root: string, target: string) => {
  const rel = relative(root, target);
  return rel !== "" && !rel.startsWith(".." + sep) && rel !== ".." && !isAbsolute(rel);
};

/** `file:///abs/path` (a standard file URL) or `file://rel/path` (relative to the input dir). */
function pathFromRef(ref: string, root: string): string {
  const rest = ref.slice(FILE_MARKER.length);
  if (rest === "") {
    throw new LocalFileError(
      `"${ref}" names no file.`,
      `Pass file://<path relative to ${root}> or file:///<absolute path inside it>.`
    );
  }
  if (rest.startsWith("/")) {
    try {
      return fileURLToPath(ref);
    } catch {
      throw new LocalFileError(
        `"${ref}" is not a valid file URL.`,
        `Pass file://<path relative to ${root}> or file:///<absolute path inside it>.`
      );
    }
  }
  return resolve(root, rest);
}

async function readLocalFile(ref: string, budget: { left: number }): Promise<File> {
  const configured = CONFIG.inputDir;
  if (!configured) {
    throw new LocalFileError(
      `Local files are disabled, so "${ref}" cannot be sent.`,
      "Pass an https:// or data: URL instead. To allow local files, the user must set REPLICATE_INPUT_DIR to a directory in the MCP client's env block and restart the server; only files inside it can be sent."
    );
  }
  const fix = `Put the file inside REPLICATE_INPUT_DIR (${configured}) and pass file://<path relative to it>, or pass an https:// URL.`;

  let root: string;
  try {
    root = await realpath(configured);
  } catch {
    throw new LocalFileError(
      `REPLICATE_INPUT_DIR (${configured}) does not exist or cannot be read.`,
      "The user must create that directory or point REPLICATE_INPUT_DIR at an existing one, then restart the server."
    );
  }

  const requested = pathFromRef(ref, root);
  let real: string;
  try {
    real = await realpath(requested);
  } catch {
    // Do not reveal whether a path outside the sandbox exists.
    if (!isInside(root, resolve(requested))) {
      throw new LocalFileError(`"${ref}" is outside REPLICATE_INPUT_DIR.`, fix);
    }
    throw new LocalFileError(`"${ref}" does not exist.`, fix);
  }
  // realpath resolves `..` and every symlink, so this also refuses links that
  // point out of the sandbox.
  if (!isInside(root, real)) {
    throw new LocalFileError(`"${ref}" is outside REPLICATE_INPUT_DIR.`, fix);
  }

  const limit = CONFIG.inputMaxBytes;
  const tooBig = (size: number) =>
    new LocalFileError(
      `"${ref}" is ${size} bytes; the limit is ${limit} bytes per file and ${MAX_INPUT_BYTES_CEILING} bytes per call.`,
      "Send a smaller file, or host it and pass an https:// URL. The user can raise REPLICATE_INPUT_MAX_MB (at most 100)."
    );

  // stat before open: opening a FIFO or device could block or have side effects.
  const pre = await stat(real);
  if (!pre.isFile()) {
    throw new LocalFileError(`"${ref}" is not a regular file.`, fix);
  }
  if (pre.size > limit || pre.size > budget.left) throw tooBig(pre.size);

  const flags =
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
  const handle = await open(real, flags);
  let bytes: Buffer;
  try {
    // Check the opened file itself, in case the path was swapped after stat.
    const st = await handle.stat();
    if (!st.isFile()) {
      throw new LocalFileError(`"${ref}" is not a regular file.`, fix);
    }
    if (st.size > limit || st.size > budget.left) throw tooBig(st.size);
    bytes = await handle.readFile();
  } finally {
    await handle.close();
  }
  if (bytes.length > limit || bytes.length > budget.left) throw tooBig(bytes.length);
  budget.left -= bytes.length;

  const type = MIME_BY_EXT[extname(real).toLowerCase()] ?? "application/octet-stream";
  return new File([new Uint8Array(bytes)], basename(real), { type });
}

/**
 * Returns `input` with every `file://` value (at any depth in arrays and plain
 * objects) replaced by a `File` the replicate client uploads itself. Values
 * without the marker, including the whole input when there are none, are
 * returned unchanged. Throws LocalFileError (with a `fix`) when local files
 * are disabled or a path is not allowed.
 */
export async function prepareInput<T>(input: T): Promise<T> {
  const budget = { left: MAX_INPUT_BYTES_CEILING };
  const walk = async (value: unknown): Promise<unknown> => {
    if (isLocalFileRef(value)) return readLocalFile(value, budget);
    if (Array.isArray(value)) {
      const out: unknown[] = [];
      for (const item of value) out.push(await walk(item));
      return out;
    }
    if (isPlainObject(value)) {
      const out: Record<string, unknown> = {};
      for (const [key, item] of Object.entries(value)) out[key] = await walk(item);
      return out;
    }
    return value;
  };
  if (!containsLocalFileRef(input)) return input;
  return (await walk(input)) as T;
}

function containsLocalFileRef(value: unknown): boolean {
  if (isLocalFileRef(value)) return true;
  if (Array.isArray(value)) return value.some(containsLocalFileRef);
  if (isPlainObject(value)) return Object.values(value).some(containsLocalFileRef);
  return false;
}
