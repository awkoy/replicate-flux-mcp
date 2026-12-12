import { replicate } from "../services/replicate.js";
import { handleError } from "../utils/error.js";
import type {
  CallToolResult,
  ServerContext,
} from "@modelcontextprotocol/server";
import { mimeFor } from "../utils/image.js";
import { formatFromUrl } from "../utils/modelInput.js";
import { saveOutput, savedContent, savedField } from "../utils/saveOutput.js";
import { resolveEditModelId } from "../utils/editModels.js";
import type { EditImageParams } from "../types/newTools.js";
import { loadLocalFiles, uploadLocalFiles } from "../utils/localFiles.js";

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj =>
  typeof x === "object" && x !== null && !Array.isArray(x);

/** What edit_image needs to know about a model's input, from its OpenAPI schema. */
type ModelInputs = {
  properties: Record<string, Obj>;
  components: Obj;
};

// Editing models disagree on the image field's name (input_image, image,
// input_images, ...). Known names first, in order; then any other image URI
// field the schema declares.
const PREFERRED_IMAGE_FIELDS = [
  "input_image",
  "image",
  "input_images",
  "image_input",
  "images",
  "image_url",
  "init_image",
];

const OPTION_FIELDS = [
  "aspect_ratio",
  "output_format",
  "seed",
  "safety_tolerance",
] as const;

const schemaCache = new Map<string, ModelInputs>();

/** Test hook: forget cached model schemas. */
export function clearEditSchemaCache() {
  schemaCache.clear();
}

class EditInputError extends Error {
  constructor(message: string, readonly fix: string) {
    super(message);
  }
}

async function loadModelInputs(
  modelId: string,
  signal: AbortSignal
): Promise<ModelInputs> {
  const cached = schemaCache.get(modelId);
  if (cached) return cached;

  const [owner, name] = modelId.split("/");
  const info = await replicate.models.get(owner, name, { signal });
  const openapi = info?.latest_version?.openapi_schema as unknown;
  const components =
    isObj(openapi) && isObj(openapi.components) && isObj(openapi.components.schemas)
      ? openapi.components.schemas
      : undefined;
  const input = components && isObj(components.Input) ? components.Input : undefined;
  if (!components || !input || !isObj(input.properties)) {
    throw new EditInputError(
      `Model ${modelId} publishes no input schema, so edit_image cannot tell where to send the image.`,
      "Use another model_id, or call get_model_schema and run the model with run_replicate_model."
    );
  }

  const properties: Record<string, Obj> = {};
  for (const [key, value] of Object.entries(input.properties)) {
    if (isObj(value)) properties[key] = value;
  }
  const inputs = { properties, components };
  schemaCache.set(modelId, inputs);
  return inputs;
}

const isUri = (prop: unknown) => isObj(prop) && prop.format === "uri";
const isArray = (prop: Obj) => prop.type === "array";

function findImageField(properties: Record<string, Obj>): string | undefined {
  const preferred = PREFERRED_IMAGE_FIELDS.find((name) => name in properties);
  if (preferred) return preferred;
  return Object.keys(properties).find((name) => {
    const prop = properties[name];
    return (
      /image/i.test(name) &&
      !/mask/i.test(name) &&
      (isUri(prop) || (isArray(prop) && isUri(prop.items)))
    );
  });
}

/** Cog writes enum fields as `allOf: [{ $ref: "#/components/schemas/X" }]`. */
function enumOf(prop: Obj, components: Obj): unknown[] | undefined {
  if (Array.isArray(prop.enum)) return prop.enum;
  const refs = Array.isArray(prop.allOf) ? prop.allOf : [];
  for (const ref of refs) {
    const target =
      isObj(ref) && typeof ref.$ref === "string"
        ? components[ref.$ref.split("/").pop() ?? ""]
        : undefined;
    if (isObj(target) && Array.isArray(target.enum)) return target.enum;
  }
  return undefined;
}

function checkOption(
  field: string,
  value: string | number,
  prop: Obj,
  components: Obj,
  modelId: string
) {
  const allowed = enumOf(prop, components);
  if (allowed && !allowed.includes(value)) {
    throw new EditInputError(
      `${modelId} does not accept ${field}="${value}".`,
      `Use one of: ${allowed.join(", ")}; or omit ${field}.`
    );
  }
  if (typeof value === "number") {
    const { minimum, maximum } = prop;
    if (
      (typeof minimum === "number" && value < minimum) ||
      (typeof maximum === "number" && value > maximum)
    ) {
      throw new EditInputError(
        `${modelId} does not accept ${field}=${value}.`,
        `Use a value between ${minimum ?? "-∞"} and ${maximum ?? "∞"}; or omit ${field}.`
      );
    }
  }
}

const MIME_BY_EXT: Record<string, string> = {
  png: "image/png",
  webp: "image/webp",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
};

function mimeOf(url: string, format?: string): string {
  const ext = url.split("?")[0].split(".").pop()?.toLowerCase() ?? "";
  return MIME_BY_EXT[ext] ?? (format ? mimeFor(format) : "image/png");
}

type OutputItem = { url?: () => unknown; blob?: () => Promise<Blob> } | string;

export const registerEditImageTool = async (
  input: EditImageParams,
  ctx: ServerContext
): Promise<CallToolResult> => {
  const signal = ctx.mcpReq.signal;
  try {
    const localImage = await loadLocalFiles(input.image); // before any network call
    const modelId = resolveEditModelId(input.model_id);
    const { properties, components } = await loadModelInputs(modelId, signal);

    const imageField = findImageField(properties);
    if (!imageField) {
      throw new EditInputError(
        `${modelId} declares no image input field.`,
        `Pick an image-editing model, or call get_model_schema for ${modelId} and use run_replicate_model.`
      );
    }
    if (!("prompt" in properties)) {
      throw new EditInputError(
        `${modelId} declares no prompt input field.`,
        `Call get_model_schema for ${modelId} and use run_replicate_model.`
      );
    }

    const predictionInput: Obj = { prompt: input.prompt };
    const ignored: string[] = [];
    for (const field of OPTION_FIELDS) {
      const value = input[field];
      if (value === undefined) continue;
      const prop = properties[field];
      if (!prop) {
        ignored.push(field);
        continue;
      }
      checkOption(field, value, prop, components, modelId);
      predictionInput[field] = value;
    }
    // Uploaded only once every option passed, so a refused call sends no file.
    const image = await uploadLocalFiles(localImage, signal);
    predictionInput[imageField] = isArray(properties[imageField]) ? [image] : image;

    const output = (await replicate.run(modelId, {
      signal,
      input: predictionInput,
    })) as OutputItem | OutputItem[];
    const item = Array.isArray(output) ? output[0] : output;
    const url =
      typeof item === "string"
        ? item
        : typeof item?.url === "function"
          ? String(item.url())
          : undefined;
    if (!url) {
      throw new Error(`${modelId} returned no image.`);
    }
    const saved = await saveOutput(item, "edit_image", {
      format: formatFromUrl(url) ?? input.output_format,
    });

    const structuredContent = {
      url,
      prompt: input.prompt,
      model: modelId,
      image_field: imageField,
      ...(input.output_format ? { format: input.output_format } : {}),
      ...(input.aspect_ratio ? { aspect_ratio: input.aspect_ratio } : {}),
      ...(input.seed !== undefined ? { seed: input.seed } : {}),
      ...(ignored.length ? { ignored_options: ignored } : {}),
      ...savedField(saved),
    };

    const content: CallToolResult["content"] = [
      { type: "text", text: `Edited image URL: ${url}` },
      ...savedContent(saved),
    ];
    if (input.support_image_mcp_response_type !== false) {
      const blob =
        typeof item === "object" && typeof item.blob === "function"
          ? await item.blob()
          : await (await fetch(url, { signal })).blob();
      content.push({
        type: "image",
        data: Buffer.from(await blob.arrayBuffer()).toString("base64"),
        mimeType: mimeOf(url, input.output_format),
      });
    }
    content.push({
      type: "text",
      text:
        `Edited by ${modelId} with prompt: ${input.prompt}` +
        (ignored.length
          ? `\nNot sent (the model has no such input): ${ignored.join(", ")}`
          : ""),
    });

    return { content, structuredContent };
  } catch (error) {
    if (error instanceof EditInputError) {
      return {
        content: [
          { type: "text", text: `Error: ${error.message}\nFix: ${error.fix}` },
        ],
        isError: true,
      };
    }
    return handleError(error);
  }
};
