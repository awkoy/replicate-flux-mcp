import { ProtocolErrorCode, ProtocolError } from "@modelcontextprotocol/server";
import { CONFIG } from "../config/index.js";

export type ReplicateModelId =
  | `${string}/${string}`
  | `${string}/${string}:${string}`;

export const IMAGE_GENERATION_MODEL_IDS = [
  "black-forest-labs/flux-schnell",
  "google/imagen-4",
  "black-forest-labs/flux-kontext-pro",
  "ideogram-ai/ideogram-v3-turbo",
  "black-forest-labs/flux-1.1-pro",
  "black-forest-labs/flux-dev",
  "black-forest-labs/flux-3.1-image",
  "black-forest-labs/flux-3-image",
  "black-forest-labs/flux-2-max",
  "black-forest-labs/flux-2-pro",
  "black-forest-labs/flux-2-flex",
  "black-forest-labs/flux-2-dev",
  "black-forest-labs/flux-2-klein-4b",
  "black-forest-labs/flux-2-klein-9b",
  "black-forest-labs/flux-1.1-pro-ultra",
  "black-forest-labs/flux-krea-dev",
  "black-forest-labs/flux-kontext-max",
] as const satisfies readonly ReplicateModelId[];

export const SVG_GENERATION_MODEL_IDS = [
  "recraft-ai/recraft-v3-svg",
] as const satisfies readonly ReplicateModelId[];

export const VIDEO_MODEL_IDS = [
  "minimax/video-01",
  "luma/reframe-video",
  "topazlabs/video-upscale",
] as const satisfies readonly ReplicateModelId[];

export const IMAGE_RESTORE_MODEL_IDS = [
  "topazlabs/image-upscale",
  "szcho/codeformer",
  "tencentarc/gfpgan",
] as const satisfies readonly ReplicateModelId[];

const IMAGE_MODEL_SET = new Set<ReplicateModelId>(IMAGE_GENERATION_MODEL_IDS);
const SVG_MODEL_SET = new Set<ReplicateModelId>(SVG_GENERATION_MODEL_IDS);
const ALL_ALLOWED_MODEL_IDS = new Set<string>([
  ...IMAGE_GENERATION_MODEL_IDS,
  ...SVG_GENERATION_MODEL_IDS,
  ...VIDEO_MODEL_IDS,
  ...IMAGE_RESTORE_MODEL_IDS,
]);

function formatAllowed(modelIds: readonly string[]) {
  return modelIds.join(", ");
}

export function resolveImageModelId(requested?: string): ReplicateModelId {
  const modelId = (requested ?? CONFIG.imageModelId) as ReplicateModelId;
  if (!IMAGE_MODEL_SET.has(modelId)) {
    throw new ProtocolError(
      ProtocolErrorCode.InvalidParams,
      `model_id "${modelId}" is not allowed for image generation. Allowed: ${formatAllowed(
        IMAGE_GENERATION_MODEL_IDS
      )}.`
    );
  }
  return modelId;
}

export function resolveSvgModelId(requested?: string): ReplicateModelId {
  const modelId = (requested ?? CONFIG.svgModelId) as ReplicateModelId;
  if (!SVG_MODEL_SET.has(modelId)) {
    throw new ProtocolError(
      ProtocolErrorCode.InvalidParams,
      `model_id "${modelId}" is not allowed for SVG generation. Allowed: ${formatAllowed(
        SVG_GENERATION_MODEL_IDS
      )}.`
    );
  }
  return modelId;
}

export function assertAllowedModelId(
  modelId: string
): asserts modelId is ReplicateModelId {
  if (!ALL_ALLOWED_MODEL_IDS.has(modelId)) {
    throw new ProtocolError(
      ProtocolErrorCode.InvalidParams,
      `model_id "${modelId}" is not in the allowlist. Allowed: ${formatAllowed(
        [
          ...IMAGE_GENERATION_MODEL_IDS,
          ...SVG_GENERATION_MODEL_IDS,
          ...VIDEO_MODEL_IDS,
          ...IMAGE_RESTORE_MODEL_IDS,
        ]
      )}.`
    );
  }
}
