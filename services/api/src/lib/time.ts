/** ISO timestamp from an injectable clock, or the current time. */
export function nowIso(clock?: { now?: () => string }): string {
  return clock?.now?.() ?? new Date().toISOString();
}
