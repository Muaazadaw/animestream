// Stale-while-revalidate cache for slow third-party answers (server only).
//
// On Cloudflare Workers Next's own data cache (`fetch(..., { next: { revalidate } })`)
// keeps nothing, because no incremental cache is configured, so without this every page
// view would ask AniList, the stream sources and the artwork sites again. Answers are kept
// in two places:
//
// - memory, per Worker isolate: free and instant, but lost whenever the isolate is recycled;
// - Redis (Upstash), shared by every isolate and kept across deploys (~250 ms a read).
//
// A fresh answer is returned as is. A stale one is returned at once while a fresh copy is
// fetched in the background (kept alive with the Worker's waitUntil), so a visitor only ever
// waits for an upstream when nothing has been cached yet. If the upstream fails, the stale
// copy keeps being served.

import { getCloudflareContext } from "@opennextjs/cloudflare";
import { hasRedis, redisClient } from "./redis";

type Entry<T> = { at: number; data: T };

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
  /** False keeps it out of Redis (large or short-lived answers stay in memory only). */
  persist?: boolean | ((data: T) => boolean);
};

const MEMORY_LIMIT = 400;
const memory = new Map<string, Entry<unknown> & { until: number }>();
const inflight = new Map<string, Promise<unknown>>();

function fromMemory<T>(key: string): Entry<T> | null {
  const e = memory.get(key);
  if (!e) return null;
  if (e.until < Date.now()) {
    memory.delete(key);
    return null;
  }
  // Re-insert so the Map's order doubles as least-recently-used.
  memory.delete(key);
  memory.set(key, e);
  return e as Entry<T>;
}

function toMemory(key: string, entry: Entry<unknown>, keep: number) {
  memory.set(key, { ...entry, until: Date.now() + keep * 1000 });
  while (memory.size > MEMORY_LIMIT) memory.delete(memory.keys().next().value!);
}

/**
 * Keep `work` running after the response has been sent. On Workers that needs the
 * request's waitUntil; elsewhere (next dev, Node) the promise simply carries on.
 */
export function background(work: Promise<unknown>) {
  work.catch(() => {});
  try {
    getCloudflareContext().ctx.waitUntil(work);
  } catch {
    // Not inside a Worker request: nothing to do.
  }
}

async function read<T>(key: string, keep: number): Promise<Entry<T> | null> {
  const hit = fromMemory<T>(key);
  if (hit) return hit;
  if (!hasRedis()) return null;
  const stored = await redisClient()
    .get<Entry<T>>(key)
    .catch(() => null);
  if (stored && typeof stored.at === "number") {
    toMemory(key, stored, keep);
    return stored;
  }
  return null;
}

/** Fetch a fresh answer and store it. Concurrent calls for one key share a single fetch. */
function refresh<T>(key: string, opts: CacheOptions<T>, load: () => Promise<T>): Promise<T> {
  const running = inflight.get(key);
  if (running) return running as Promise<T>;
  const job = (async () => {
    try {
      const data = await load();
      const entry: Entry<T> = { at: Date.now(), data };
      toMemory(key, entry, opts.keep);
      const persist = typeof opts.persist === "function" ? opts.persist(data) : opts.persist !== false;
      if (persist && hasRedis()) {
        await redisClient()
          .set(key, entry, { ex: opts.keep })
          .catch(() => {});
      }
      return data;
    } finally {
      inflight.delete(key);
    }
  })();
  inflight.set(key, job);
  background(job);
  return job;
}

/** `load()`'s answer for `key`, cached as described at the top of this file. */
export async function cached<T>(key: string, opts: CacheOptions<T>, load: () => Promise<T>): Promise<T> {
  const entry = await read<T>(key, opts.keep);
  if (entry) {
    const fresh = opts.freshFor ? opts.freshFor(entry.data) : opts.fresh;
    if (Date.now() - entry.at < fresh * 1000) return entry.data;
    const job = refresh(key, opts, load);
    if (!opts.mustRefresh?.(entry.data)) return entry.data;
    // Worth a short wait for the newer answer, but never worse than the stale one.
    const wait = new Promise<T>((resolve) => setTimeout(() => resolve(entry.data), opts.waitMs ?? 4000));
    return Promise.race([job.catch(() => entry.data), wait]);
  }
  return refresh(key, opts, load);
}

