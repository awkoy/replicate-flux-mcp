import type { CallToolResult } from "@modelcontextprotocol/server";
import type { Model } from "replicate";
import { replicate } from "../services/replicate.js";
import { concatenateFromSchema } from "./outputContent.js";

/**
 * Resolves a run_replicate_model reference to what replicate.run() needs.
 *
 * Replicate runs a model without a version only for official models
 * (POST /v1/models/{owner}/{name}/predictions); every other model needs
 * POST /v1/predictions with a version id. replicate.run("owner/name") always
 * takes the official-model route, so for community models we look the model
 * up first (GET /v1/models/{owner}/{name}, free and creates nothing) and pin
 * its latest version. No prediction is ever created twice.
 */

export type ResolvedModelRef = {
  /** Reference to hand to replicate.run(). */
  ref: `${string}/${string}` | `${string}/${string}:${string}`;
  /** Version id this server filled in, when the caller gave none. */
  autoVersion?: string;
  /**
   * Whether the model's output schema says its array output is streamed text
   * to be joined (language models). Undefined when no lookup was made (an
   * explicit version) or the schema does not say.
   */
  concatenate?: boolean;
};

type Lookup = {
  isOfficial: boolean | undefined;
  latestVersion: string | undefined;
  concatenate: boolean | undefined;
};

/** How long a successful lookup is reused before Replicate is asked again. */
export const MODEL_REF_TTL_MS = 10 * 60 * 1000;

type Entry = {
  promise: Promise<Lookup>;
  /** Aborts the shared request; fired only once every waiting call has given up. */
  controller: AbortController;
  waiters: number;
  settled: boolean;
  expiresAt: number;
};

// One shared lookup per owner/name, reused for MODEL_REF_TTL_MS. Rejected
// lookups are evicted so a transient failure is retried on the next call.
const lookups = new Map<string, Entry>();

export function clearModelRefCache(): void {
  lookups.clear();
}

function abortError(): Error {
  return Object.assign(new Error("The operation was aborted"), { name: "AbortError" });
}

function startLookup(key: string, owner: string, name: string): Entry {
  const controller = new AbortController();
  const entry: Entry = {
    controller,
    waiters: 0,
    settled: false,
    expiresAt: Infinity,
    promise: Promise.resolve()
      .then(() => replicate.models.get(owner, name, { signal: controller.signal }))
      .then((model: Partial<Model> | undefined) => ({
        isOfficial: typeof model?.is_official === "boolean" ? model.is_official : undefined,
        latestVersion: model?.latest_version?.id || undefined,
        concatenate: concatenateFromSchema(model?.latest_version?.openapi_schema),
      })),
  };
  entry.promise.then(
    () => {
      entry.settled = true;
      entry.expiresAt = Date.now() + MODEL_REF_TTL_MS;
    },
    () => {
      entry.settled = true;
      if (lookups.get(key) === entry) lookups.delete(key);
    }
  );
  lookups.set(key, entry);
  return entry;
}

/**
 * Waits for the shared lookup while watching only this call's signal: one
 * caller cancelling never fails another. The shared request itself is
 * aborted only when every caller waiting on it has cancelled.
 */
function lookupModel(owner: string, name: string, signal?: AbortSignal): Promise<Lookup> {
  if (signal?.aborted) return Promise.reject(abortError());

  const key = `${owner}/${name}`;
  let entry = lookups.get(key);
  if (!entry || (entry.settled && Date.now() >= entry.expiresAt) || entry.controller.signal.aborted) {
    entry = startLookup(key, owner, name);
  }
  if (entry.settled) return entry.promise;

  const shared = entry;
  // A caller without a signal never cancels, so it keeps the request alive.
  shared.waiters++;
  if (!signal) return shared.promise;

  return new Promise<Lookup>((resolve, reject) => {
    const onAbort = () => {
      shared.waiters--;
      if (shared.waiters === 0 && !shared.settled) {
        shared.controller.abort();
        if (lookups.get(key) === shared) lookups.delete(key);
      }
      reject(abortError());
    };
    signal.addEventListener("abort", onAbort, { once: true });
    shared.promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      }
    );
  });
}

const toolError = (message: string, fix: string): CallToolResult => ({
  isError: true,
  content: [{ type: "text", text: `Error: ${message}\nFix: ${fix}` }],
});

/**
 * Returns the reference to run, or a tool error result. A reference with an
 * explicit `:version` is passed through untouched without any lookup.
 * Lookup failures (404, auth, network) are thrown for handleError.
 */
export async function resolveModelRef(
  model: string,
  signal?: AbortSignal
): Promise<ResolvedModelRef | { error: CallToolResult }> {
  if (model.includes(":")) return { ref: model as ResolvedModelRef["ref"] };

  // The tool's input schema already guarantees exactly `owner/name`; only
  // dot segments slip through, and those would rewrite the request path.
  const [owner, name] = model.split("/");
  if ([owner, name].some((part) => part === "." || part === "..")) {
    return {
      error: toolError(
        `'${model}' is not a valid model reference.`,
        "Use the model's 'owner/name' as shown on replicate.com, or find it with search_models."
      ),
    };
  }

  const { isOfficial, latestVersion, concatenate } = await lookupModel(owner, name, signal);

  // Official models run by name; that is also the only route for official
  // models that publish no versions.
  if (isOfficial === true) return { ref: `${owner}/${name}`, concatenate };

  if (latestVersion) {
    return { ref: `${owner}/${name}:${latestVersion}`, autoVersion: latestVersion, concatenate };
  }

  // The API did not say whether the model is official and there is no version
  // to pin: running by name is the only option left.
  if (isOfficial === undefined) return { ref: `${owner}/${name}`, concatenate };

  return {
    error: toolError(
      `Model '${owner}/${name}' is not an official Replicate model, so it needs a version, and it has no published version (latest_version is empty).`,
      `Pass an explicit version as '${owner}/${name}:<version_id>' (see the model's Versions tab on replicate.com), or pick another model with search_models.`
    ),
  };
}
