const MAX_PAST_MS = 365 * 24 * 60 * 60 * 1000;

/**
 * Safely parse an optional ISO-8601 timestamp (used by mock/simulation tools to
 * backdate generated activity within the last 7 days).
 * Returns a Date clamped to <= now, or null if omitted/invalid.
 */
export function parseOptionalTimestamp(value) {
  if (value === undefined || value === null || value === '') {
    return null;
  }
  const d = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (Number.isNaN(d.getTime())) {
    return null;
  }
  const nowMs = Date.now();
  if (d.getTime() > nowMs) {
    return new Date(nowMs);
  }
  if (nowMs - d.getTime() > MAX_PAST_MS) {
    return null;
  }
  return d;
}
