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

// Upstash's Node build sends every request with cache: "no-store", and one such fetch while `next build`
// prerenders the home page turns it into a page rendered on every visit (and slows the build past its
// 60 s limit). During the build only, ask for the platform default instead; at run time nothing changes
// (the Worker uses Upstash's Cloudflare build, which sets no cache mode).
const buildOptions = process.env.NEXT_PHASE === "phase-production-build" ? { cache: "default" as RequestCache } : {};

/** The shared Redis client. Throws when the credentials aren't configured. */
export function redisClient(): Redis {
  if (client) return client;
  const creds = credentials();
  if (!creds) throw new Error("UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN are not set");
  // Commands issued in the same tick are batched into one HTTP request.
  client = new Redis({ ...creds, enableAutoPipelining: true, ...buildOptions });
  return client;
}

/** Bytes in the accounts database and how many fit, from its own INFO report (the client has no call for it). Throws when it refuses. */
export async function databaseSize(): Promise<{ used: number; max: number }> {
  const creds = credentials();
  if (!creds) throw new Error("No database is set");
  const res = await fetch(creds.url, {
    method: "POST",
    cache: "no-store",
    headers: { Authorization: `Bearer ${creds.token}` },
    body: '["INFO"]',
    signal: AbortSignal.timeout(8000),
  });
  const { result = "", error } = (await res.json()) as { result?: string; error?: string };
  if (error) throw new Error(error);
  const bytes = (name: string) => Number(new RegExp(`^${name}:(\\d+)`, "m").exec(result)?.[1] ?? NaN);
  return { used: bytes("total_data_size"), max: bytes("max_data_size") };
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
  return (cacheClientInstance ??= new Redis({ url, token, enableAutoPipelining: true, ...buildOptions }));
}

// Cached pictures (a base64 copy of every cover and manga image) are most of what the cache holds and
// outgrew one free database. They live in the PICTURE_REDIS_<n>_URL / _TOKEN databases, one per n from 1,
// chosen by a hash of the key; everything else stays in cacheClient(). Without any, pictures stay there too.
// shortcut: changing how many databases there are moves most keys, which only costs a refill of the pictures.
const PICTURE_PREFIXES = ["img:", "mimg:"];
let pictureShards: Redis[] = [];

function pictureDatabases(): Redis[] {
  if (pictureShards.length) return pictureShards;
  const found: Redis[] = [];
  for (let n = 1; n <= 9; n++) {
    const url = process.env[`PICTURE_REDIS_${n}_URL`];
    const token = process.env[`PICTURE_REDIS_${n}_TOKEN`];
    if (!url || !token) break;
    found.push(new Redis({ url, token, enableAutoPipelining: true, ...buildOptions }));
  }
  return (pictureShards = found);
}

/** The database that holds this cache key (see lib/cache.ts). */
export function cacheClientFor(key: string): Redis {
  if (!PICTURE_PREFIXES.some((p) => key.startsWith(p))) return cacheClient();
  const shards = pictureDatabases();
  if (!shards.length) return cacheClient();
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  return shards[(h >>> 0) % shards.length];
}
