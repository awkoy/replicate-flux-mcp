/**
 * REPLICATE_MAX_WAIT_SECONDS: how long run_replicate_model waits for a
 * prediction in total (the create call's `Prefer: wait` plus polling) before it
 * hands back the prediction id instead of the output. The prediction is never
 * cancelled because of it; get_prediction picks it up later.
 *
 * The default stays under the 60 s request timeout most MCP clients use.
 * "0" turns the limit off (wait until the prediction finishes, as before).
 */
export const DEFAULT_MAX_WAIT_SECONDS = 50;

/** Milliseconds; Infinity when the limit is off. */
export function resolveMaxWaitMs(raw: string | undefined): number {
  const value = raw?.trim();
  if (!value) return DEFAULT_MAX_WAIT_SECONDS * 1000;
  if (/^\d+$/.test(value)) {
    const seconds = Number(value);
    return seconds === 0 ? Infinity : seconds * 1000;
  }
  console.error(
    `Ignoring REPLICATE_MAX_WAIT_SECONDS=${JSON.stringify(raw)}: expected a whole number of seconds (0 = no limit); using ${DEFAULT_MAX_WAIT_SECONDS}.`
  );
  return DEFAULT_MAX_WAIT_SECONDS * 1000;
}
