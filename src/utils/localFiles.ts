import { constants } from "node:fs";
import { open, realpath, stat } from "node:fs/promises";
import { basename, extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CONFIG } from "../config/index.js";
import { replicate } from "../services/replicate.js";
import { inputDirProblem, isInside } from "./inputDir.js";

/**
 * Local input files.
 *
 * A model input value that is exactly a `file://` reference names a file on
 * the machine running this server. It is read, uploaded to Replicate's file
 * API, and replaced with the uploaded file's URL before the prediction starts.
 *
 * Why an explicit `file://` marker: model inputs are free text, and a prompt
 * such as "/imagine a cat" or "./notes" must never be mistaken for a path.
 * Only a whole value of the form `file://<no whitespace>` is a reference;
 * every other string (prompts, https:// and data: URLs, text that merely
 * mentions file://) passes through untouched. Spaces in names are written
 * %20, as in any file URL.
 *
 * This lets the language model send a local file to a third-party service, so
 * it is off unless REPLICATE_INPUT_DIR names a sandbox directory. Only regular,
 * singly linked files inside it can be read: the path is checked lexically
 * before the file system is touched (no `..`, UNC, drive letters), again after
 * realpath (no symlinks out), and once more on the opened descriptor (no
 * swapped directories). Sizes, file count and nesting depth are capped. File
 * contents are never logged or echoed.
 *
 * Uploads use the client's files API directly rather than passing Blobs to
 * `predictions.create`: on an upload error the client's default strategy
 * falls back to inline data: URIs, which would put the file's bytes into
 * `prediction.input` (returned by get_prediction / prediction_list).
 */

export const FILE_MARKER = "file://";

/** Hard ceiling: the replicate client's file upload limit is 100 MiB. */
export const MAX_INPUT_BYTES_CEILING = 100 * 1024 * 1024;
/** Local files per tool call. */
export const MAX_FILES_PER_CALL = 16;
/** Arrays/objects deeper than this are not scanned for references. */
export const MAX_SCAN_DEPTH = 32;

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

const REF = /^file:\/\/\S+$/;

/** A whole value `file://` + at least one character, no whitespace. */
export const isLocalFileRef = (value: unknown): value is string =>
  typeof value === "string" && REF.test(value);

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== "object" || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

const usage = (root: string) =>
  `Pass file://<path relative to ${root}> (spaces as %20) or file:///<absolute path inside it>.`;

/**
 * The absolute path a reference names, checked lexically against the sandbox
 * before anything touches the file system (a UNC path on Windows would open an
 * SMB connection inside realpath).
 */
function pathFromRef(ref: string, roots: string[], fix: string): string {
  const rest = ref.slice(FILE_MARKER.length);
  let path: string;
  try {
    if (rest.startsWith("/") && !rest.startsWith("//")) {
      path = fileURLToPath(ref);
    } else {
      const rel = decodeURIComponent(rest);
      if (rel.includes("\\") || rel.startsWith("/") || /^[A-Za-z]:/.test(rel) || rel.includes("\0")) {
        throw new Error("not a plain relative path");
      }
      path = resolve(roots[0], rel);
    }
  } catch {
    throw new LocalFileError(`"${ref}" is not a valid file reference.`, usage(roots[0]));
  }
  if (path.startsWith("\\\\") || path.startsWith("//") || !roots.some((r) => isInside(r, path))) {
    throw new LocalFileError(`"${ref}" is outside REPLICATE_INPUT_DIR.`, fix);
  }
  return path;
}

async function readLocalFile(ref: string, budget: { left: number }): Promise<File> {
  const configured = CONFIG.inputDir;
  if (!configured) {
    throw new LocalFileError(
      `Local files are disabled, so "${ref}" cannot be sent.`,
      "Pass an https:// or data: URL instead. To allow local files, the user must set REPLICATE_INPUT_DIR to a dedicated directory in the MCP client's env block and restart the server; only files inside it can be sent."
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
  const broad = inputDirProblem(root);
  if (broad) throw new LocalFileError(broad, "The user must point REPLICATE_INPUT_DIR at a dedicated folder and restart the server.");

  const requested = pathFromRef(ref, [root, configured], fix);
  const outside = () => new LocalFileError(`"${ref}" is outside REPLICATE_INPUT_DIR.`, fix);
  const notRegular = () => new LocalFileError(`"${ref}" is not a regular file.`, fix);

  let real: string;
  try {
    real = await realpath(requested);
  } catch {
    throw new LocalFileError(`"${ref}" does not exist.`, fix);
  }
  // realpath resolves `..` and every symlink: this refuses links out of the sandbox.
  if (!isInside(root, real)) throw outside();

  const limit = Math.min(CONFIG.inputMaxBytes, budget.left);
  const tooBig = (size: number | string) =>
    new LocalFileError(
      `"${ref}" is ${size} bytes; the limit is ${CONFIG.inputMaxBytes} bytes per file and ${MAX_INPUT_BYTES_CEILING} bytes per call.`,
      "Send a smaller file, or host it and pass an https:// URL. The user can raise REPLICATE_INPUT_MAX_MB (at most 100)."
    );

  // stat before open: opening a FIFO or device could block or have side effects.
  const pre = await stat(real);
  if (!pre.isFile()) throw notRegular();
  if (pre.size > limit) throw tooBig(pre.size);

  const flags =
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
  const handle = await open(real, flags);
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    const st = await handle.stat();
    if (!st.isFile()) throw notRegular();
    // A hard link is invisible to realpath and may point at a file outside.
    if (st.nlink > 1) {
      throw new LocalFileError(
        `"${ref}" has more than one hard link, so it may be a file from outside REPLICATE_INPUT_DIR.`,
        `Copy the file into REPLICATE_INPUT_DIR instead of hard-linking it. ${fix}`
      );
    }
    // O_NOFOLLOW guards only the last component: a directory in the middle of
    // the path could have been swapped for a symlink between the checks and
    // open(). Resolve the path again and require the very same file.
    let again: string;
    try {
      again = await realpath(requested);
    } catch {
      throw outside();
    }
    if (!isInside(root, again)) throw outside();
    const now = await stat(again);
    if (now.dev !== st.dev || now.ino !== st.ino) throw outside();
    if (st.size > limit) throw tooBig(st.size);

    // Read at most size + 1 bytes: a file that grew after fstat is refused
    // instead of being read to EOF.
    const buf = new Uint8Array(st.size + 1);
    let n = 0;
    while (n < buf.length) {
      const { bytesRead } = await handle.read(buf, n, buf.length - n, n);
      if (bytesRead === 0) break;
      n += bytesRead;
    }
    if (n > st.size) throw tooBig(`more than ${st.size} (it changed while reading)`);
    bytes = buf.subarray(0, n);
  } finally {
    await handle.close();
  }
  budget.left -= bytes.length;

  // Name it after the reference (a link inside the sandbox keeps its own name).
  const type = MIME_BY_EXT[extname(requested).toLowerCase()] ?? "application/octet-stream";
  return new File([bytes], basename(requested), { type });
}

/** The input's `file://` references, read from disk; nothing is uploaded yet. */
export type LoadedInput<T> = { value: T; files: number };

/**
 * Reads every `file://` reference in `input` (at any depth up to
 * MAX_SCAN_DEPTH in arrays and plain objects) into a `File`. Makes no network
 * calls, so tools can refuse a bad reference before contacting Replicate.
 * Values without references, including the whole input when there are none,
 * are returned unchanged (same object). Throws LocalFileError with a `fix`.
 */
export async function loadLocalFiles<T>(input: T): Promise<LoadedInput<T>> {
  const budget = { left: MAX_INPUT_BYTES_CEILING };
  let files = 0;
  const walk = async (value: unknown, depth: number): Promise<unknown> => {
    if (isLocalFileRef(value)) {
      files += 1;
      if (files > MAX_FILES_PER_CALL) {
        throw new LocalFileError(
          `Too many local files in one call (more than ${MAX_FILES_PER_CALL}).`,
          `Send at most ${MAX_FILES_PER_CALL} file:// values per call.`
        );
      }
      return readLocalFile(value, budget);
    }
    if (depth >= MAX_SCAN_DEPTH) return value;
    if (Array.isArray(value)) {
      let changed = false;
      const out: unknown[] = [];
      for (const item of value) {
        const next = await walk(item, depth + 1);
        changed ||= next !== item;
        out.push(next);
      }
      return changed ? out : value;
    }
    if (isPlainObject(value)) {
      let changed = false;
      const entries: [string, unknown][] = [];
      for (const [key, item] of Object.entries(value)) {
        const next = await walk(item, depth + 1);
        changed ||= next !== item;
        entries.push([key, next]);
      }
      // fromEntries defines own properties, so a "__proto__" key stays a key.
      return changed ? Object.fromEntries(entries) : value;
    }
    return value;
  };
  const value = (await walk(input, 0)) as T;
  return { value, files };
}

/**
 * Uploads the Files from loadLocalFiles with Replicate's files API (no data:
 * URI fallback) and puts each upload's URL in its place.
 */
export async function uploadLocalFiles<T>(
  loaded: LoadedInput<T>,
  signal?: AbortSignal
): Promise<T> {
  if (loaded.files === 0) return loaded.value;
  const walk = async (value: unknown, depth = 0): Promise<unknown> => {
    if (value instanceof File) {
      const uploaded = (await replicate.files.create(value, {}, { signal })) as {
        urls?: { get?: unknown };
      };
      const url = uploaded?.urls?.get;
      if (typeof url !== "string") {
        throw new Error(`Replicate accepted ${value.name} but returned no file URL.`);
      }
      return url;
    }
    if (depth >= MAX_SCAN_DEPTH) return value;
    if (Array.isArray(value)) {
      const out: unknown[] = [];
      for (const item of value) out.push(await walk(item, depth + 1));
      return out;
    }
    if (isPlainObject(value)) {
      const entries: [string, unknown][] = [];
      for (const [key, item] of Object.entries(value)) {
        entries.push([key, await walk(item, depth + 1)]);
      }
      return Object.fromEntries(entries);
    }
    return value;
  };
  return (await walk(loaded.value)) as T;
}

/** loadLocalFiles + uploadLocalFiles: the input with references replaced by Replicate file URLs. */
export async function prepareInput<T>(input: T, signal?: AbortSignal): Promise<T> {
  return uploadLocalFiles(await loadLocalFiles(input), signal);
}
