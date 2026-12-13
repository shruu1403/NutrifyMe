/**
 * Simple in-memory rate limiter for AI routes (PRD 8): 20 calls per user per
 * hour. Good enough for the MVP demo — it resets on server restart and is
 * per-instance; a table-based limiter can replace it later.
 */

const WINDOW_MS = 60 * 60 * 1000;
const MAX_CALLS = 20;

const hits = new Map<string, number[]>();

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  /** Seconds until the oldest call leaves the window; only set when blocked. */
  retryAfterSeconds: number;
}

export function checkAiRateLimit(userId: string): RateLimitResult {
  const now = Date.now();
  const timestamps = (hits.get(userId) ?? []).filter((t) => now - t < WINDOW_MS);

  if (timestamps.length >= MAX_CALLS) {
    const oldest = Math.min(...timestamps);
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil((WINDOW_MS - (now - oldest)) / 1000)),
    };
  }

  timestamps.push(now);
  hits.set(userId, timestamps);
  return { allowed: true, remaining: MAX_CALLS - timestamps.length, retryAfterSeconds: 0 };
}
