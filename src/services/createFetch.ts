/**
 * fetch for the replicate client that never resends a prediction-creating
 * POST after it failed without a response.
 *
 * The client (1.4, `withAutomaticRetries`) retries a request up to five times
 * when fetch throws, whatever the method. For `POST .../predictions` a thrown
 * fetch (connection reset, timeout) may come after Replicate already accepted
 * the request, so a resend starts, and bills, a second prediction. The client
 * reuses the same `init` object for every attempt, so a create whose first
 * attempt threw rethrows that error instead of sending again. Responses such
 * as 429 (nothing was created) are still retried by the client as before, and
 * every other request (GET polling, cancel, file downloads) is untouched.
 */
type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

const isCreate = (input: string | URL | Request, init?: RequestInit): boolean => {
  if ((init?.method ?? "GET").toUpperCase() !== "POST") return false;
  const href = input instanceof Request ? input.url : String(input);
  try {
    return new URL(href).pathname.endsWith("/predictions");
  } catch {
    return false;
  }
};

export function noResendOfCreates(
  // Looked up per call so the global fetch can be replaced (tests, polyfills).
  fetchImpl: Fetch = (input, init) => globalThis.fetch(input, init)
): Fetch {
  const failed = new WeakMap<object, unknown>();
  return async (input, init) => {
    if (!init || !isCreate(input, init)) return fetchImpl(input, init);
    if (failed.has(init)) throw failed.get(init);
    try {
      return await fetchImpl(input, init);
    } catch (error) {
      failed.set(init, error);
      throw error;
    }
  };
}
