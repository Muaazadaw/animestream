// Stale-while-revalidate cache for slow third-party answers (server only).
//
// On Cloudflare Workers Next's own data cache (`fetch(..., { next: { revalidate } })`)
// keeps nothing, because no incremental cache is configured, so without this every page
// view would ask AniList, the stream sources and the artwork sites again. Answers are kept
// in two places:
//
// - memory, per Worker isolate: free and instant, but lost whenever the isolate is recycled;
// - the R2 bucket, shared by every isolate and kept across deploys (Redis on a host without one).
//   Not Redis on Workers: that database is billed by its traffic and holds the accounts, and in December 2026
//   the cache used the month's traffic up, which took sign-in and every server list down with it.
//
// A fresh answer is returned as is. A stale one is returned at once while a fresh copy is
// fetched in the background (kept alive with the Worker's waitUntil), so a visitor only ever
// waits for an upstream when nothing has been cached yet. If the upstream fails, the stale
// copy keeps being served.

import { getCloudflareContext } from "@opennextjs/cloudflare";
import { proxiedImages } from "./images";
import { cacheClientFor, hasRedis } from "./redis";

type Entry<T> = { at: number; data: T };

// `next build` prerenders pages on this machine, without the Worker's secrets (TMDB_API_KEY and others), so
// what it fetches can be poorer than what the Worker has. During a build the cache is only read: a stored
// answer is used as it is, stale or not, and nothing the build fetches is stored.
export const BUILDING = process.env.NEXT_PHASE === "phase-production-build";

export type CacheOptions<T> = {
  /** Seconds an answer counts as fresh. */
  fresh: number;
  /** Seconds a stale answer is kept as a fallback. */
  keep: number;
  /** Fresh time for a particular answer instead of `fresh` (e.g. shorter for empty ones). */
  freshFor?: (data: T) => number;
  /** A stale answer that must not be shown without first trying for a fresh one. */
  mustRefresh?: (data: T) => boolean;
  /** How long to wait for that refresh before falling back to the stale answer (ms). */
  waitMs?: number;
  /** False keeps it out of the shared store (large or short-lived answers stay in memory only). */
  persist?: boolean | ((data: T) => boolean);
};

// A Worker isolate has 128 MB in all, so memory holds at most ~24 MB of answers (sizes are
// estimated from their JSON) and skips any single answer over 2 MB.
const MEMORY_BUDGET = 24_000_000;
const MEMORY_ITEM_MAX = 2_000_000;
const memory = new Map<string, Entry<unknown> & { until: number; size: number }>();
let memoryUsed = 0;
const inflight = new Map<string, Promise<unknown>>();

function fromMemory<T>(key: string): Entry<T> | null {
  const e = memory.get(key);
  if (!e) return null;
  if (e.until < Date.now()) {
    forget(key);
    return null;
  }
  // Re-insert so the Map's order doubles as least-recently-used.
  memory.delete(key);
  memory.set(key, e);
  return e as Entry<T>;
}

function forget(key: string) {
  const e = memory.get(key);
  if (!e) return;
  memoryUsed -= e.size;
  memory.delete(key);
}

function toMemory(key: string, entry: Entry<unknown>, keep: number) {
  forget(key);
  const size = (JSON.stringify(entry.data) ?? "").length;
  if (size > MEMORY_ITEM_MAX) return;
  memory.set(key, { ...entry, until: Date.now() + keep * 1000, size });
  memoryUsed += size;
  // Least recently used first (see fromMemory).
  while (memoryUsed > MEMORY_BUDGET && memory.size) forget(memory.keys().next().value!);
}

/**
 * Keep `work` running after the response has been sent. On Workers that needs the
 * request's waitUntil; elsewhere (next dev, Node) the promise simply carries on.
 */
export function background(work: Promise<unknown>) {
  // waitUntil gets the caught copy: a failed background refresh (AniList's "Not Found." for a missing
  // title, say) keeps the stale answer and must not be reported as the request's or cron's exception.
  const settled = work.catch(() => {});
  try {
    getCloudflareContext().ctx.waitUntil(settled);
  } catch {
    // Not inside a Worker request: nothing to do.
  }
}

type Bucket = {
  get(key: string): Promise<{ text(): Promise<string>; body: ReadableStream; httpMetadata?: { contentType?: string } } | null>;
  put(key: string, value: string | Uint8Array, options?: { httpMetadata: { contentType: string } }): Promise<unknown>;
  delete(key: string): Promise<void>;
  list(options: { cursor?: string }): Promise<{ objects: { size: number }[]; truncated: boolean; cursor?: string }>;
};

/** The bucket bound in wrangler.jsonc, or null (another host, a build). */
async function sharedBucket(): Promise<Bucket | null> {
  if (BUILDING) return null;
  try {
    const { env } = await getCloudflareContext({ async: true });
    return (env as { IMAGES_BUCKET?: Bucket }).IMAGES_BUCKET ?? null;
  } catch {
    return null;
  }
}

/** Where an answer sits in the bucket: pictures at the top, as they always have, everything else under "cache/". */
const inBucket = (key: string) => (/^m?img:/.test(key) ? key : `cache/${key}`);

/** Bytes in the bucket, or null without one. shortcut: one request per 1,000 files, so ask rarely; past ~500,000 files use Cloudflare's usage API. */
export async function bucketBytes(): Promise<number | null> {
  const bucket = await sharedBucket();
  if (!bucket) return null;
  let bytes = 0;
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ cursor });
    for (const o of page.objects) bytes += o.size;
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return bytes;
}

/** A chapter page kept by keepPage, or null. */
export async function keptPage(name: string): Promise<{ body: ReadableStream; type: string } | null> {
  const o = await (await sharedBucket())?.get(`page/${name}`).catch(() => null);
  return o ? { body: o.body, type: o.httpMetadata?.contentType ?? "image/jpeg" } : null;
}

/** Keeps a chapter page as it is, in the background. R2 only; the bucket's rule for "page/" deletes it after a week. */
export function keepPage(name: string, bytes: Uint8Array, type: string) {
  background(sharedBucket().then((b) => b?.put(`page/${name}`, bytes, { httpMetadata: { contentType: type } })));
}

async function read<T>(key: string, keep: number): Promise<Entry<T> | null> {
  const hit = fromMemory<T>(key);
  // Artwork saved before it moved behind /api/cover is rewritten here too, so a copy composed in
  // another cache (the manga feed, a season list) can't send a page back to AniList's slow CDN.
  if (hit) {
    hit.data = proxiedImages(hit.data);
    return hit;
  }
  const bucket = await sharedBucket();
  if (!bucket && !hasRedis()) return null;
  const stored = bucket
    ? await bucket
        .get(inBucket(key))
        .then(async (o) => (o ? (JSON.parse(await o.text()) as Entry<T>) : null))
        .catch(() => null)
    : await cacheClientFor(key)
        .get<Entry<T>>(key)
        .catch(() => null);
  // The bucket doesn't delete an answer when its time is up, so that is checked here.
  if (stored && typeof stored.at === "number" && Date.now() - stored.at < keep * 1000) {
    stored.data = proxiedImages(stored.data);
    toMemory(key, stored, keep);
    return stored;
  }
  return null;
}

/** Stores an answer for the other isolates. shortcut: a file in the bucket stays until a rule on the bucket removes it. */
async function share(key: string, entry: Entry<unknown>, keep: number) {
  const bucket = await sharedBucket();
  if (bucket) await bucket.put(inBucket(key), JSON.stringify(entry));
  else if (hasRedis()) await cacheClientFor(key).set(key, entry, { ex: keep });
}

/** Drop an entry from memory and the shared store (a corrupt copy, so the next read loads it again). */
export async function dropCache(key: string): Promise<void> {
  forget(key);
  const bucket = await sharedBucket();
  if (bucket) return bucket.delete(inBucket(key)).catch(() => {});
  if (!hasRedis()) return;
  await cacheClientFor(key)
    .del(key)
    .catch(() => {});
}

/** What's stored under `key` now (fresh or not), without loading anything. */
export async function peekCache<T>(key: string, keep: number): Promise<T | null> {
  return (await read<T>(key, keep))?.data ?? null;
}

/** Fetch a fresh answer and store it. Concurrent calls for one key share a single fetch. */
export function refreshCache<T>(key: string, opts: CacheOptions<T>, load: () => Promise<T>): Promise<T> {
  const running = inflight.get(key);
  if (running) return running as Promise<T>;
  const job = (async () => {
    try {
      const data = proxiedImages(await load());
      const entry: Entry<T> = { at: Date.now(), data };
      toMemory(key, entry, opts.keep);
      const persist = typeof opts.persist === "function" ? opts.persist(data) : opts.persist !== false;
      // Nobody waits for the copy to be stored, least of all when the store is slow or refuses.
      if (persist && !BUILDING) background(share(key, entry, opts.keep));
      return data;
    } finally {
      inflight.delete(key);
    }
  })();
  inflight.set(key, job);
  // During `next build` there is no Worker request to keep the job alive, and the caller awaits it.
  if (!BUILDING) background(job);
  return job;
}

/** `load()`'s answer for `key`, cached as described at the top of this file. */
export async function cached<T>(key: string, opts: CacheOptions<T>, load: () => Promise<T>): Promise<T> {
  const entry = await read<T>(key, opts.keep);
  if (entry) {
    const fresh = opts.freshFor ? opts.freshFor(entry.data) : opts.fresh;
    if (BUILDING || Date.now() - entry.at < fresh * 1000) return entry.data;
    const job = refreshCache(key, opts, load);
    if (!opts.mustRefresh?.(entry.data)) return entry.data;
    // Worth a short wait for the newer answer, but never worse than the stale one.
    const wait = new Promise<T>((resolve) => setTimeout(() => resolve(entry.data), opts.waitMs ?? 4000));
    return Promise.race([job.catch(() => entry.data), wait]);
  }
  return refreshCache(key, opts, load);
}

