// Covers for titles whose own source has none that loads. Server only.
//
// Some sources list a cover address that answers 404 (MangaBuddy UK has many), so the title would
// show a grey tile with its initials. MangaBaka / MangaUpdates usually have the cover: it is looked
// up by the title's name and kept (lib/cache.ts), so each name is asked about once.

import { cached } from "../cache";
import { catalogInfo } from "./catalogs";
import { norm } from "./text";

/**
 * Whether a cover address actually serves a picture. Only covers loaded straight from their site
 * are checked; ones that go through this site's image route (they need a Referer) are taken as fine.
 */
export async function coverWorks(url: string | null | undefined): Promise<boolean> {
  if (!url) return false;
  if (!url.startsWith("https://")) return true;
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36" },
      cache: "no-store",
      signal: AbortSignal.timeout(3000),
    });
    void res.body?.cancel();
    return res.ok && (res.headers.get("content-type") ?? "").startsWith("image/");
  } catch {
    return false;
  }
}

/** A cover for this title from MangaBaka or MangaUpdates, by name, or null. */
export function fallbackCover(name: string): Promise<string | null> {
  const key = `manga:cover:fallback:${norm(name).slice(0, 120)}`;
  return cached(
    key,
    { fresh: 7 * 86400, keep: 30 * 86400, freshFor: (c) => (c ? 7 * 86400 : 6 * 3600), persist: (c) => !!c },
    async () => (await catalogInfo([name]).catch(() => null))?.cover ?? null,
  ).catch(() => null);
}
