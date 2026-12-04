// OpenNext settings for the Cloudflare Worker.
// See https://opennext.js.org/cloudflare/caching
import { defineCloudflareConfig } from "@opennextjs/cloudflare";
import kvIncrementalCache from "@opennextjs/cloudflare/overrides/incremental-cache/kv-incremental-cache";
import memoryQueue from "@opennextjs/cloudflare/overrides/queue/memory-queue";

export default defineCloudflareConfig({
	// Next's cache (timed pages and `fetch(..., { next: { revalidate } })`) lives in Workers KV
	// (the NEXT_INC_CACHE_KV binding). Without it Workers keep nothing and every visit
	// renders and fetches from scratch. R2 would also do, but isn't enabled on the account.
	incrementalCache: kvIncrementalCache,
	// Stale pages are re-rendered in the background through the WORKER_SELF_REFERENCE binding.
	queue: memoryQueue,
});
