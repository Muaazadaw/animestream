// Cached AniList GraphQL requests (server only).
//
// AniList allows roughly 90 requests a minute per IP. Every server-side request
// from this site leaves through one proxy IP (see lib/anilist-endpoint.ts), so a
// single visit that prefetches a dozen pages can trip that limit and make a page
// fail with "Too Many Requests".
//
// Public (token-less) queries are cached in memory and Redis (lib/cache.ts):
// repeats are answered from there instead of AniList, and if AniList does answer
// 429 the last good copy is served rather than breaking the page.

import { anilistEndpoint } from "./anilist-endpoint";
import { cached } from "./cache";
import { proxiedImages } from "./images";

type Payload = { query: string; variables?: Record<string, unknown> };

/** AniList says "too many requests" or is briefly down: not the caller's fault. */
export class AniListRateLimited extends Error {
  constructor(message: string) {
    super(message);
  }
}

/**
 * How long a cached answer is kept; stale copies are served while refreshing, on 429, and when
 * the proxy can't be reached (a week, so an outage there shows older data instead of an error).
 */
const KEEP_SECONDS = 7 * 86400;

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
 * `ttl` is how long the answer counts as fresh (seconds); an older copy is still served
 * straight away while a fresh one is fetched (lib/cache.ts). Requests with a token are
 * personal, so they are never cached. `preferFresh` waits up to 4 s for the fresh copy first.
 */
export async function anilistQuery<T>(
  payload: Payload,
  opts: { ttl?: number; token?: string | null; key?: string; preferFresh?: boolean } = {},
): Promise<T> {
  const ttl = opts.ttl ?? 3600;
  if (opts.token) return proxiedImages(await run<T>(payload, ttl, opts.token));
  // A query whose variables include the time gets a fixed `key`, so its last answer is still
  // there to fall back on once the time has moved on.
  const key = opts.key ? `anilist:gql:${opts.key}` : await cacheKey(payload);
  // Every cached answer (this one included) comes back with its artwork behind /api/cover; see
  // lib/cache.ts. A signed-in copy is personal and never cached, so it is rewritten here.
  return cached<T>(key, { fresh: ttl, keep: KEEP_SECONDS, ...(opts.preferFresh ? { mustRefresh: () => true } : {}) }, async () => {
    try {
      return await run<T>(payload, ttl);
    } catch (e) {
      // Busy or unreachable for a moment (a burst of requests through the one proxy IP):
      // one more try shortly before the page shows an error.
      if (!(e instanceof AniListRateLimited)) throw e;
      await new Promise((r) => setTimeout(r, 1500));
      return run<T>(payload, ttl);
    }
  });
}

/** One request to AniList (through the proxy when set). */
async function run<T>(payload: Payload, ttl: number, token?: string): Promise<T> {
  const { url, headers } = anilistEndpoint();
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      ...headers,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ query: payload.query, variables: payload.variables ?? {} }),
    // Lets a page using this be statically rendered (and is Next's own cache off Workers).
    next: { revalidate: ttl },
    // Never let a slow upstream hold a page open indefinitely.
    signal: AbortSignal.timeout(12_000),
  }).catch((e) => {
    throw new AniListRateLimited(`AniList couldn't be reached (${String(e).slice(0, 80)}).`);
  });

  const json = (await res.json().catch(() => null)) as { data?: T; errors?: { message?: string }[] } | null;
  if (!res.ok || !json || json.errors) {
    const message = json?.errors?.[0]?.message ?? `AniList request failed (${res.status})`;
    // Busy or down: the cache answers with its last good copy when it has one.
    if (res.status === 429 || res.status >= 500) throw new AniListRateLimited(message);
    throw new Error(message);
  }
  return json.data as T;
}
