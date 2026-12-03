// Cached AniList GraphQL requests (server only).
//
// AniList allows roughly 90 requests a minute per IP. Every server-side request
// from this site leaves through one proxy IP (see lib/anilist-endpoint.ts), so a
// single visit that prefetches a dozen pages can trip that limit and make a page
// fail with "Too Many Requests".
//
// Public (token-less) queries are cached in Redis, which the site already uses:
// repeats are answered from Redis instead of AniList, and if AniList does answer
// 429 the last good copy is served rather than breaking the page.

import { anilistEndpoint } from "./anilist-endpoint";
import { hasRedis, redisClient } from "./redis";

type Payload = { query: string; variables?: Record<string, unknown> };

type Cached<T> = { at: number; data: T };

/** AniList says "too many requests" or is briefly down: not the caller's fault. */
export class AniListRateLimited extends Error {
  constructor(message: string) {
    super(message);
  }
}

/** How long a cached answer is kept in Redis; stale copies are a fallback on 429. */
const KEEP_SECONDS = 6 * 3600;

/** A stable, short key for a query (Web Crypto works in Node and Workers). */
async function cacheKey(payload: Payload): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  const digest = await crypto.subtle.digest("SHA-1", bytes);
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `anilist:gql:${hex}`;
}

/**
 * Run an AniList GraphQL query.
 *
 * `ttl` is how long the answer counts as fresh (seconds). Requests with a token
 * are personal, so they are never cached.
 */
export async function anilistQuery<T>(payload: Payload, opts: { ttl?: number; token?: string | null } = {}): Promise<T> {
  const ttl = opts.ttl ?? 3600;
  const cacheable = !opts.token && hasRedis();
  const key = cacheable ? await cacheKey(payload) : "";

  if (cacheable) {
    const hit = await redisClient()
      .get<Cached<T>>(key)
      .catch(() => null);
    if (hit && Date.now() - hit.at < ttl * 1000) return hit.data;
  }

  const { url, headers } = anilistEndpoint();
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      ...headers,
      ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
    },
    body: JSON.stringify({ query: payload.query, variables: payload.variables ?? {} }),
    // Never let a slow upstream hold a page open indefinitely.
    signal: AbortSignal.timeout(15_000),
    next: { revalidate: ttl },
  }).catch((e) => {
    throw new AniListRateLimited(`AniList couldn't be reached (${String(e).slice(0, 80)}).`);
  });

  const json = (await res.json().catch(() => null)) as { data?: T; errors?: { message?: string }[] } | null;
  if (!res.ok || !json || json.errors) {
    const message = json?.errors?.[0]?.message ?? `AniList request failed (${res.status})`;
    // Rather than fail the page, reuse an older answer when AniList is busy.
    if (cacheable && (res.status === 429 || res.status >= 500)) {
      const stale = await redisClient()
        .get<Cached<T>>(key)
        .catch(() => null);
      if (stale) {
        console.warn(`[anilist] ${res.status}; serving cached copy from ${Math.round((Date.now() - stale.at) / 1000)}s ago`);
        return stale.data;
      }
      throw new AniListRateLimited(message);
    }
    throw new Error(message);
  }

  const data = json.data as T;
  if (cacheable) {
    await redisClient()
      .set(key, { at: Date.now(), data } satisfies Cached<T>, { ex: KEEP_SECONDS })
      .catch(() => {});
  }
  return data;
}
