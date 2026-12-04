// Simple rate limit per IP for the public ticket endpoint (/api/submit). In memory, per server instance:
// on Vercel each instance counts on its own, so this is a brake against quick bursts, not a hard global cap.
// The store-based limits in lib/intake.ts (per sender per hour, per day) still apply on top.

const g = globalThis as unknown as { __rateLimit?: Map<string, number[]> };
const hits = (g.__rateLimit ??= new Map<string, number[]>());

export const RATE_LIMIT_MESSAGE = "Zu viele Anfragen in kurzer Zeit. Bitte warte ein paar Minuten und versuche es dann noch einmal.";

/** Read on every call, so tests can change them. Default: 10 requests per 10 minutes. */
function config() {
  return { max: Number(process.env.SUBMIT_RATE_MAX || 10), windowMs: Number(process.env.SUBMIT_RATE_WINDOW_MS || 10 * 60 * 1000) };
}

/** Counts one request for this key. Returns false if the key is over the limit (the request is not counted). */
export function allowRequest(key: string, now = Date.now()): boolean {
  const { max, windowMs } = config();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= max) {
    hits.set(key, recent);
    return false;
  }
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < windowMs)) hits.delete(k); // keep memory small
  return true;
}

/** For tests. */
export function resetRateLimit(): void {
  hits.clear();
}
