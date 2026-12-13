// Upstash Redis client (server only). REST credentials come from the
// environment: UPSTASH_REDIS_REST_URL / _TOKEN (KV_REST_API_URL / _TOKEN are
// accepted too, e.g. from Vercel KV).
//
// The client is created on first use rather than at import time: on Cloudflare
// Workers the environment bindings aren't available until a request runs, and
// local development without Redis still works (lib/db.ts falls back to a JSON
// file when this isn't configured).

import { Redis } from "@upstash/redis";

function credentials(): { url: string; token: string } | null {
  const url = process.env.UPSTASH_REDIS_REST_URL ?? process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN ?? process.env.KV_REST_API_TOKEN;
  return url && token ? { url, token } : null;
}

/** True when the Upstash (or Vercel KV) REST credentials are set. */
export function hasRedis(): boolean {
  return credentials() !== null;
}

let client: Redis | null = null;

/** The shared Redis client. Throws when the credentials aren't configured. */
export function redisClient(): Redis {
  if (client) return client;
  const creds = credentials();
  if (!creds) throw new Error("UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN are not set");
  // Commands issued in the same tick are batched into one HTTP request.
  client = new Redis({ ...creds, enableAutoPipelining: true });
  return client;
}

let cacheClientInstance: Redis | null = null;

/**
 * Client for the answer cache (lib/cache.ts). Uses its own database when
 * CACHE_REDIS_REST_URL / _TOKEN are set, so cache traffic doesn't eat the
 * accounts database's quota; otherwise it shares the main client.
 */
export function cacheClient(): Redis {
  const url = process.env.CACHE_REDIS_REST_URL;
  const token = process.env.CACHE_REDIS_REST_TOKEN;
  if (!url || !token) return redisClient();
  return (cacheClientInstance ??= new Redis({ url, token, enableAutoPipelining: true }));
}
