// Browser-side cache for /api/watch/<id>.
//
// The detail page starts this request while the visitor reads (see components/WatchWarm), and
// the watch page asks for the same promise when it opens: arriving from a show's page then costs
// no extra round trip, and going back to an episode paints from memory.

import type { WatchData } from "./watch-data";

export type WatchResult = { ok: true; data: WatchData } | { ok: false; missing?: boolean; busy?: boolean };

type Entry = { at: number; promise: Promise<WatchResult>; data?: WatchData };

/** How long a remembered answer is reused; the server caches the lists for 10 minutes anyway. */
const TTL = 5 * 60 * 1000;

const entries = new Map<number, Entry>();

/** The answer already in memory for this title, if it is still warm. */
export function peekWatchData(id: number): WatchData | null {
  const e = entries.get(id);
  return e?.data && Date.now() - e.at < TTL ? e.data : null;
}

/** Everything the watch page needs; concurrent callers share one request. */
export function loadWatchData(id: number, force = false): Promise<WatchResult> {
  const hit = entries.get(id);
  if (!force && hit && Date.now() - hit.at < TTL) return hit.promise;

  const entry: Entry = { at: Date.now(), promise: Promise.resolve({ ok: false, busy: true }) };
  entry.promise = fetch(`/api/watch/${id}`, {
    cache: force ? "no-store" : "default",
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(12_000),
  })
    .then(async (res): Promise<WatchResult> => {
      if (res.status === 404) return { ok: false, missing: true };
      if (!res.ok) return { ok: false, busy: true };
      const data = (await res.json()) as WatchData;
      entry.data = data;
      return { ok: true, data };
    })
    .catch((): WatchResult => ({ ok: false, busy: true }));

  entries.set(id, entry);
  // A failure is not worth remembering; a newer request may have replaced this entry already.
  entry.promise.then((r) => {
    if (!r.ok && entries.get(id) === entry) entries.delete(id);
  });
  return entry.promise;
}
