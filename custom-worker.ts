// The Worker's entry point: OpenNext's Next.js handler, plus a scheduled task.
//
// AniList requests go through the proxy in anilist-proxy/ (on Render, whose free plan puts a
// service to sleep after 15 idle minutes and takes most of a minute to wake). The cron trigger
// in wrangler.jsonc calls its health check every 10 minutes so it never falls asleep.

// @ts-ignore: built by `opennextjs-cloudflare build`
import { default as handler } from "./.open-next/worker.js";

export default {
  fetch: handler.fetch,
  async scheduled(_event: unknown, env: { ANILIST_PROXY_URL?: string }, ctx: { waitUntil(p: Promise<unknown>): void }) {
    const url = (env.ANILIST_PROXY_URL ?? "").trim();
    if (url) ctx.waitUntil(fetch(url, { signal: AbortSignal.timeout(60_000) }).catch(() => null));
  },
};

// Durable Objects OpenNext's caching uses must be exported from the entry point.
// @ts-ignore: built by `opennextjs-cloudflare build`
export { DOQueueHandler, DOShardedTagCache, BucketCachePurge } from "./.open-next/worker.js";
