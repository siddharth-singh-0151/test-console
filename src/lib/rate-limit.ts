/** Fixed-window rate limiting backed by D1, keyed per caller so one client can't lock out others. */
import type { Env } from "../env";
import { ApiError } from "./http";

export interface RateLimit {
  limit: number;
  windowMs: number;
}

/**
 * Counts a request against a bucket and throws 429 (with Retry-After) once it passes the limit in
 * the current window. Best-effort: if the counter query itself fails, the request is allowed rather
 * than failing closed, since the limiter is a guard rail, not the authorization.
 */
export async function rateLimit(env: Env, bucket: string, { limit, windowMs }: RateLimit): Promise<void> {
  const now = Date.now();
  const windowStart = Math.floor(now / windowMs) * windowMs;
  let count = 1;
  try {
    const row = await env.DB.prepare(
      `INSERT INTO tc_rate_limits (bucket, window_start, count) VALUES (?, ?, 1)
       ON CONFLICT(bucket) DO UPDATE SET
         count = CASE WHEN tc_rate_limits.window_start = excluded.window_start THEN tc_rate_limits.count + 1 ELSE 1 END,
         window_start = excluded.window_start
       RETURNING count`,
    )
      .bind(bucket, windowStart)
      .first<{ count: number }>();
    count = row?.count ?? 1;
  } catch {
    return;
  }
  if (count > limit) {
    const retryAfter = Math.max(1, Math.ceil((windowStart + windowMs - now) / 1000));
    throw new ApiError("rate_limited", "too many requests; retry later", { "Retry-After": String(retryAfter) });
  }
}

/** The caller's IP for rate-limit keys; off Cloudflare's edge it falls back to a shared bucket. */
export function clientIp(request: Request): string {
  return request.headers.get("CF-Connecting-IP") ?? "unknown";
}
