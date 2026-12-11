import type { CallToolResult } from "@modelcontextprotocol/server";
import type { Model } from "replicate";
import { replicate } from "../services/replicate.js";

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
};

type Lookup = { isOfficial: boolean | undefined; latestVersion: string | undefined };

// One lookup per owner/name for the life of the process. Rejected lookups are
// evicted so a transient failure is retried on the next call.
const lookups = new Map<string, Promise<Lookup>>();

export function clearModelRefCache(): void {
  lookups.clear();
}

function lookupModel(owner: string, name: string, signal?: AbortSignal): Promise<Lookup> {
  const key = `${owner}/${name}`;
  let pending = lookups.get(key);
  if (!pending) {
    pending = Promise.resolve()
      .then(() => replicate.models.get(owner, name, { signal }))
      .then((model: Partial<Model> | undefined) => ({
        isOfficial: typeof model?.is_official === "boolean" ? model.is_official : undefined,
        latestVersion: model?.latest_version?.id || undefined,
      }));
    lookups.set(key, pending);
    pending.catch(() => {
      if (lookups.get(key) === pending) lookups.delete(key);
    });
  }
  return pending;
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

  const [owner, name, ...rest] = model.split("/");
  if (!owner || !name || rest.length > 0) {
    return { ref: model as ResolvedModelRef["ref"] };
  }

  const { isOfficial, latestVersion } = await lookupModel(owner, name, signal);

  // Official models run by name; that is also the only route for official
  // models that publish no versions.
  if (isOfficial === true) return { ref: `${owner}/${name}` };

  if (latestVersion) {
    return { ref: `${owner}/${name}:${latestVersion}`, autoVersion: latestVersion };
  }

  // The API did not say whether the model is official and there is no version
  // to pin: running by name is the only option left.
  if (isOfficial === undefined) return { ref: `${owner}/${name}` };

  return {
    error: toolError(
      `Model '${owner}/${name}' is not an official Replicate model, so it needs a version, and it has no published version (latest_version is empty).`,
      `Pass an explicit version as '${owner}/${name}:<version_id>' (see the model's Versions tab on replicate.com), or pick another model with search_models.`
    ),
  };
}
