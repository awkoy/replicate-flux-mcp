import { ProtocolError, ProtocolErrorCode } from "@modelcontextprotocol/server";

/** Models edit_image accepts by default: instruction-based image editors. */
export const EDIT_MODEL_IDS = [
  "black-forest-labs/flux-kontext-pro",
  "black-forest-labs/flux-kontext-max",
  "black-forest-labs/flux-2-pro",
  "black-forest-labs/flux-2-flex",
] as const;

const MODEL_REF = /^[\w.-]+\/[\w.-]+$/;

/**
 * The operator's REPLICATE_EDIT_MODEL_ID becomes the default and is allowed
 * alongside the built-in list, so a deployment can pick another editor
 * without a code change. Read per call so tests can set it.
 */
function defaultEditModelId(): string {
  const fromEnv = process.env.REPLICATE_EDIT_MODEL_ID?.trim();
  return fromEnv || EDIT_MODEL_IDS[0];
}

export function resolveEditModelId(requested?: string): `${string}/${string}` {
  const fallback = defaultEditModelId();
  const modelId = requested ?? fallback;
  const allowed = new Set<string>([...EDIT_MODEL_IDS, fallback]);
  if (!allowed.has(modelId) || !MODEL_REF.test(modelId)) {
    throw new ProtocolError(
      ProtocolErrorCode.InvalidParams,
      `model_id "${modelId}" is not allowed for image editing. Allowed: ${[
        ...allowed,
      ].join(", ")}.`
    );
  }
  return modelId as `${string}/${string}`;
}
