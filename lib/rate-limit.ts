// A small request limiter for the sign-in doors, kept in Redis (shared by every Worker instance). Server only.
//
// It counts attempts per visitor address in a fixed window and says when there have been too many. If Redis isn't
// configured or can't be reached it lets the request through (a broken limiter must never lock real people out).

import { hasRedis, cacheClient } from "./redis";

/** The visitor's address as Cloudflare reports it (the first hop of x-forwarded-for elsewhere). */
export function clientIp(req: Request): string {
  return (
    req.headers.get("cf-connecting-ip") ??
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    "unknown"
  );
}

/**
 * Counts one attempt under `name` for this visitor. True when it is over `max` within `windowSec` seconds.
 * Call it before doing the work it protects.
 */
export async function overLimit(req: Request, name: string, max: number, windowSec: number): Promise<boolean> {
  if (!hasRedis()) return false;
  const key = `rl:${name}:${clientIp(req)}`;
  try {
    const r = cacheClient();
    // Start the window with its expiry in the same step, so a failure between the two can't leave a counter that never resets.
    await r.set(key, 0, { nx: true, ex: windowSec });
    return (await r.incr(key)) > max;
  } catch {
    return false;
  }
}

/** Whether this visitor is already over `max` under `name`, without counting a new attempt. */
export async function lockedOut(req: Request, name: string, max: number): Promise<boolean> {
  if (!hasRedis()) return false;
  try {
    return Number((await cacheClient().get(`rl:${name}:${clientIp(req)}`)) ?? 0) > max;
  } catch {
    return false;
  }
}

/** The answer for a visitor who is over the limit. */
export function tooMany(windowSec: number): Response {
  return new Response(JSON.stringify({ error: "Too many attempts. Wait a few minutes and try again." }), {
    status: 429,
    headers: { "Content-Type": "application/json", "Retry-After": String(windowSec), "Cache-Control": "no-store" },
  });
}
