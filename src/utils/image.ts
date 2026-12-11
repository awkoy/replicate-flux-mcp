import { FileOutput } from "replicate";

export function mimeFor(format: string): string {
  return format === "jpg" ? "image/jpeg" : `image/${format}`;
}

async function fetchWithAuth(url: string): Promise<Response> {
  return fetch(url, {
    headers: { Authorization: `Bearer ${process.env.REPLICATE_API_TOKEN}` },
  });
}

export async function outputToBase64(output: FileOutput): Promise<string> {
  const blob = await output.blob();
  const buffer = Buffer.from(await blob.arrayBuffer());
  return buffer.toString("base64");
}

export async function urlToSvg(url: string): Promise<string> {
  try {
    const response = await fetchWithAuth(url);
    return response.text();
  } catch {
    throw new Error("Error fetching svg");
  }
}

export async function urlToBase64(url: string): Promise<string> {
  try {
    const response = await fetchWithAuth(url);
    const blob = await response.blob();
    const buffer = Buffer.from(await blob.arrayBuffer());
    return buffer.toString("base64");
  } catch {
    throw new Error("Error fetching image");
  }
}

const MIME_BY_EXTENSION: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  svg: "image/svg+xml",
  avif: "image/avif",
};

/** MIME type implied by a URL's file extension, if it is a known image type. */
export function mimeFromUrl(url: string): string | undefined {
  let pathname: string;
  try {
    pathname = new URL(url).pathname;
  } catch {
    pathname = url;
  }
  const ext = pathname.split(".").pop()?.toLowerCase();
  return ext ? MIME_BY_EXTENSION[ext] : undefined;
}

/** First output URL of a prediction; models return either a URL or a list of URLs. */
export function firstOutputUrl(output: unknown): string | undefined {
  const first = Array.isArray(output) ? output[0] : output;
  return typeof first === "string" && first.length > 0 ? first : undefined;
}

/**
 * Downloads an image and returns it as base64 together with its MIME type,
 * taken from the response's Content-Type, else from the URL extension.
 */
export async function urlToImage(
  url: string
): Promise<{ data: string; mimeType: string }> {
  let response: Response;
  try {
    response = await fetchWithAuth(url);
  } catch {
    throw new Error("Error fetching image");
  }
  if (!response.ok) {
    throw new Error(`Error fetching image: HTTP ${response.status}`);
  }
  const contentType = response.headers.get("content-type")?.split(";")[0].trim();
  const mimeType =
    (contentType?.startsWith("image/") ? contentType : undefined) ??
    mimeFromUrl(url) ??
    "application/octet-stream";
  const buffer = Buffer.from(await response.arrayBuffer());
  return { data: buffer.toString("base64"), mimeType };
}
