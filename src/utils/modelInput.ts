import type { FileOutput } from "replicate";
import { replicate } from "../services/replicate.js";

/**
 * The image tools' parameters (go_fast, megapixels, num_inference_steps 1-4,
 * the aspect ratio list, ...) are flux-schnell's own inputs. For these models
 * the payload is sent exactly as the tool received it and no schema is fetched.
 */
export const NATIVE_INPUT_MODEL_IDS: ReadonlySet<string> = new Set([
  "black-forest-labs/flux-schnell",
]);

type JsonSchema = Record<string, unknown>;

export type ModelInputSchema = {
  properties: Record<string, JsonSchema>;
  /** components.schemas of the model's OpenAPI document, for `$ref`s. */
  definitions: Record<string, JsonSchema>;
};

export type InputAdapter = (
  input: Record<string, unknown>
) => Record<string, unknown>;

const passThrough: InputAdapter = (input) => input;

// One in-flight or settled lookup per model id for the life of the process.
// Failed lookups are evicted so a later call can try again.
const schemaCache = new Map<string, Promise<ModelInputSchema | null>>();

const isObject = (x: unknown): x is JsonSchema =>
  typeof x === "object" && x !== null && !Array.isArray(x);

/** Extracts the Input schema from a model version's `openapi_schema`. */
export function parseInputSchema(openapi: unknown): ModelInputSchema | null {
  if (!isObject(openapi) || !isObject(openapi.components)) return null;
  const definitions = openapi.components.schemas;
  if (!isObject(definitions)) return null;
  const inputSchema = definitions.Input;
  if (!isObject(inputSchema) || !isObject(inputSchema.properties)) return null;
  return {
    properties: inputSchema.properties as Record<string, JsonSchema>,
    definitions: definitions as Record<string, JsonSchema>,
  };
}

async function fetchInputSchema(
  modelId: string
): Promise<ModelInputSchema | null> {
  try {
    const [owner, name] = modelId.split("/");
    const info = await replicate.models.get(owner, name);
    return parseInputSchema(info.latest_version?.openapi_schema);
  } catch {
    return null;
  }
}

function loadInputSchema(modelId: string): Promise<ModelInputSchema | null> {
  let pending = schemaCache.get(modelId);
  if (!pending) {
    pending = fetchInputSchema(modelId);
    schemaCache.set(modelId, pending);
    void pending.then((schema) => {
      if (!schema) schemaCache.delete(modelId);
    });
  }
  return pending;
}

/** Test hook: forget every cached schema. */
export function clearModelInputSchemaCache(): void {
  schemaCache.clear();
}

function matchesType(type: unknown, value: unknown): boolean {
  if (Array.isArray(type)) return type.some((t) => matchesType(t, value));
  switch (type) {
    case "string":
      return typeof value === "string";
    case "boolean":
      return typeof value === "boolean";
    case "integer":
      return Number.isInteger(value);
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "array":
      return Array.isArray(value);
    case "object":
      return isObject(value);
    case "null":
      return value === null;
    default:
      return true; // unknown type keyword: let Replicate decide
  }
}

/**
 * Whether `value` satisfies the subset of JSON Schema that Cog emits for
 * model inputs: type, enum/const, minimum/maximum (OpenAPI 3.0 and 3.1
 * exclusive forms), string length, and `$ref` / allOf / anyOf / oneOf.
 * Anything it cannot interpret is accepted and left to Replicate.
 */
function accepts(
  schema: JsonSchema,
  value: unknown,
  definitions: Record<string, JsonSchema>,
  depth = 0
): boolean {
  if (depth > 10) return true;
  const sub = (s: unknown) =>
    !isObject(s) || accepts(s, value, definitions, depth + 1);

  if (typeof schema.$ref === "string") {
    const name = schema.$ref.replace(/^#\/components\/schemas\//, "");
    if (!sub(definitions[name])) return false;
  }
  if (Array.isArray(schema.allOf) && !schema.allOf.every(sub)) return false;
  if (Array.isArray(schema.anyOf) && !schema.anyOf.some(sub)) return false;
  if (Array.isArray(schema.oneOf) && !schema.oneOf.some(sub)) return false;

  if (value === null && schema.nullable === true) return true;
  if (schema.type !== undefined && !matchesType(schema.type, value)) {
    return false;
  }
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) return false;
  if ("const" in schema && schema.const !== value) return false;

  if (typeof value === "number") {
    const { minimum, maximum, exclusiveMinimum, exclusiveMaximum } = schema;
    if (typeof minimum === "number") {
      if (exclusiveMinimum === true ? value <= minimum : value < minimum) {
        return false;
      }
    }
    if (typeof maximum === "number") {
      if (exclusiveMaximum === true ? value >= maximum : value > maximum) {
        return false;
      }
    }
    if (typeof exclusiveMinimum === "number" && value <= exclusiveMinimum) {
      return false;
    }
    if (typeof exclusiveMaximum === "number" && value >= exclusiveMaximum) {
      return false;
    }
  }
  if (typeof value === "string") {
    if (typeof schema.minLength === "number" && value.length < schema.minLength) {
      return false;
    }
    if (typeof schema.maxLength === "number" && value.length > schema.maxLength) {
      return false;
    }
  }
  return true;
}

/**
 * Keeps only the fields the model declares, and drops a field whose value
 * the model would reject (outside its enum or bounds) so the model falls back
 * to its own default. `prompt` is always kept; undefined values are omitted.
 */
export function fitInputToSchema(
  input: Record<string, unknown>,
  schema: ModelInputSchema
): Record<string, unknown> {
  const fitted: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined) continue;
    if (key === "prompt") {
      fitted[key] = value;
      continue;
    }
    const property = schema.properties[key];
    if (!isObject(property)) continue;
    if (accepts(property, value, schema.definitions)) fitted[key] = value;
  }
  return fitted;
}

/**
 * Returns a function that shapes the image tools' input for `modelId`.
 * flux-schnell (whose inputs the tools mirror) is passed through untouched.
 * Other models get one `models.get` lookup, cached per model in-process; if
 * that lookup fails or publishes no Input schema, the input is passed through
 * unchanged, as before.
 */
export async function getModelInputAdapter(
  modelId: string
): Promise<InputAdapter> {
  if (NATIVE_INPUT_MODEL_IDS.has(modelId)) return passThrough;
  const schema = await loadInputSchema(modelId);
  if (!schema) return passThrough;
  return (input) => fitInputToSchema(input, schema);
}

/** Some models return one file, others a list; the tools want the first. */
export function firstFileOutput(output: unknown): FileOutput {
  return (Array.isArray(output) ? output[0] : output) as FileOutput;
}

/** The format the model actually produced, read from the output URL. */
export function formatFromUrl(
  url: string
): "webp" | "jpg" | "png" | undefined {
  const path = String(url).split(/[?#]/)[0].toLowerCase();
  if (path.endsWith(".webp")) return "webp";
  if (path.endsWith(".png")) return "png";
  if (path.endsWith(".jpg") || path.endsWith(".jpeg")) return "jpg";
  return undefined;
}
