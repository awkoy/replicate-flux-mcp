import { replicate } from "../services/replicate.js";
import { handleError } from "../utils/error.js";
import type {
  CallToolResult,
  ServerContext,
} from "@modelcontextprotocol/server";
import type {
  SearchModelsOutput,
  SearchModelsParams,
} from "../types/newTools.js";

type Obj = Record<string, unknown>;

const isObj = (x: unknown): x is Obj =>
  typeof x === "object" && x !== null && !Array.isArray(x);
const str = (x: unknown) => (typeof x === "string" && x ? x : undefined);
const num = (x: unknown) => (typeof x === "number" ? x : undefined);

const MAX_DESCRIPTION = 240;
const clip = (text: string | undefined) =>
  text && text.length > MAX_DESCRIPTION
    ? `${text.slice(0, MAX_DESCRIPTION - 1)}…`
    : text;

function compactModel(entry: unknown): SearchModelsOutput["models"][number] | null {
  // /v1/search wraps each model as { model, metadata }; /v1/models returns
  // bare model objects. Accept both.
  const model = isObj(entry) && isObj(entry.model) ? entry.model : entry;
  const metadata = isObj(entry) && isObj(entry.metadata) ? entry.metadata : {};
  if (!isObj(model)) return null;
  const owner = str(model.owner);
  const name = str(model.name);
  if (!owner || !name) return null;

  const tags = Array.isArray(metadata.tags)
    ? metadata.tags.filter((t): t is string => typeof t === "string")
    : [];
  const description = clip(
    str(model.description) ?? str(metadata.generated_description)
  );
  const runCount = num(model.run_count);
  const url = str(model.url);
  return {
    model: `${owner}/${name}`,
    ...(description ? { description } : {}),
    ...(runCount !== undefined ? { run_count: runCount } : {}),
    ...(tags.length ? { tags } : {}),
    ...(url ? { url } : {}),
  };
}

function compactCollection(entry: unknown) {
  if (!isObj(entry)) return null;
  const slug = str(entry.slug);
  if (!slug) return null;
  const name = str(entry.name);
  const description = clip(str(entry.description));
  return {
    slug,
    ...(name ? { name } : {}),
    ...(description ? { description } : {}),
  };
}

const notNull = <T>(x: T | null): x is T => x !== null;

function format(result: SearchModelsOutput): string {
  if (result.models.length === 0) {
    return `No models found for "${result.query}". Try fewer or broader words.`;
  }
  const lines = result.models.map((m, i) => {
    const extras = [
      m.run_count !== undefined ? `${m.run_count.toLocaleString("en-US")} runs` : "",
      m.tags?.length ? `tags: ${m.tags.join(", ")}` : "",
    ].filter(Boolean);
    return (
      `${i + 1}. ${m.model}${extras.length ? ` (${extras.join("; ")})` : ""}` +
      (m.description ? `\n   ${m.description}` : "")
    );
  });
  let text =
    `Models matching "${result.query}":\n${lines.join("\n")}\n\n` +
    "Call get_model_schema with a model to learn its inputs, then run it with run_replicate_model.";
  if (result.collections.length) {
    text +=
      "\n\nRelated collections: " +
      result.collections.map((c) => c.name ?? c.slug).join(", ");
  }
  return text;
}

export const registerSearchModelsTool = async (
  { query, limit }: SearchModelsParams,
  ctx: ServerContext
): Promise<CallToolResult> => {
  try {
    const response = await replicate.request("/search", {
      params: { query, limit: String(limit) },
      signal: ctx.mcpReq.signal,
    });
    const body: unknown = await response.json();
    const data = isObj(body) ? body : {};

    const result: SearchModelsOutput = {
      query: str(data.query) ?? query,
      models: (Array.isArray(data.models) ? data.models : [])
        .map(compactModel)
        .filter(notNull)
        .slice(0, limit),
      collections: (Array.isArray(data.collections) ? data.collections : [])
        .map(compactCollection)
        .filter(notNull),
    };

    return {
      content: [{ type: "text", text: format(result) }],
      structuredContent: result,
    };
  } catch (error) {
    return handleError(error);
  }
};
