import type { FileOutput } from "replicate";

type Fetch = (url: string) => Promise<Response>;

/**
 * A FileOutput like the one `replicate.run` returns (a ReadableStream of the
 * file with `url()`, `blob()` and `toString()`), for outputs of predictions
 * this server polls itself. Unlike the client's own, the download starts on
 * the first read rather than when the object is made, so a URL that is only
 * reported (return_as "url", no REPLICATE_OUTPUT_DIR) is never fetched.
 */
export function createFileOutput(url: string, fetchFile: Fetch): FileOutput {
  let type = "application/octet-stream";
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;

  class LazyFileOutput extends ReadableStream<Uint8Array> {
    async blob(): Promise<Blob> {
      const chunks: BlobPart[] = [];
      const streamReader = this.getReader();
      for (;;) {
        const { done, value } = await streamReader.read();
        if (done) break;
        chunks.push(value as Uint8Array<ArrayBuffer>);
      }
      return new Blob(chunks, { type });
    }

    url(): URL {
      return new URL(url);
    }

    toString(): string {
      return url;
    }
  }

  const stream = new LazyFileOutput(
    {
      async pull(controller) {
        if (!reader) {
          const response = await fetchFile(url);
          if (!response.ok) {
            controller.error(
              new Error(`Request to ${url} failed with status ${response.status}`)
            );
            return;
          }
          type = response.headers.get("content-type") ?? type;
          if (!response.body) {
            controller.close();
            return;
          }
          reader = response.body.getReader() as ReadableStreamDefaultReader<Uint8Array>;
        }
        const { done, value } = await reader.read();
        if (done) controller.close();
        else controller.enqueue(value);
      },
      cancel(reason) {
        return reader?.cancel(reason);
      },
    },
    // Nothing is pulled (downloaded) until someone reads.
    { highWaterMark: 0 }
  );
  return stream as unknown as FileOutput;
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" &&
  value !== null &&
  Object.getPrototypeOf(value) === Object.prototype;

/**
 * The same output shape `replicate.run` produces: every https: or data: string,
 * at any depth of arrays and plain objects, becomes a FileOutput.
 */
export function toFileOutputs(output: unknown, fetchFile: Fetch): unknown {
  if (Array.isArray(output)) return output.map((v) => toFileOutputs(v, fetchFile));
  if (isPlainObject(output)) {
    return Object.fromEntries(
      Object.entries(output).map(([k, v]) => [k, toFileOutputs(v, fetchFile)])
    );
  }
  if (
    typeof output === "string" &&
    (output.startsWith("https:") || output.startsWith("data:"))
  ) {
    return createFileOutput(output, fetchFile);
  }
  return output;
}
