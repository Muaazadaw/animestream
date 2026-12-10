// Covers for titles whose own source has none that loads. Server only.
//
// Some sources list a cover address that answers 404 (MangaBuddy UK has many), so the title would
// show a grey tile with its initials. MangaBaka / MangaUpdates usually have the cover: it is looked
// up by the title's name and kept (lib/cache.ts), so each name is asked about once.

import { cached } from "../cache";
import { catalogInfo, searchBaka } from "./catalogs";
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

/**
 * Whether the databases consider a title safe, adult (18+), or don't know it. A site that doesn't
 * mark its adult titles (MangaBuddy UK's doujinshi) shows up as "unknown": nothing lists it, so it
 * is treated as adult and only appears in an adult search. Looked up once per name and kept.
 */
export function bakaRating(name: string): Promise<"safe" | "adult" | "unknown"> {
  const key = `manga:rating:${norm(name).slice(0, 120)}`;
  const same = (n: string[]) => n.some((x) => norm(x) === norm(name));
  return cached(
    key,
    { fresh: 14 * 86400, keep: 60 * 86400, freshFor: (r) => (r === "unknown" ? 86400 : 14 * 86400), persist: (r) => r !== "unknown" },
    async (): Promise<"safe" | "adult" | "unknown"> => {
      if ((await searchBaka(name, 8, false).catch(() => [])).some((t) => same(t.names))) return "safe";
      if ((await searchBaka(name, 8, true).catch(() => [])).some((t) => same(t.names))) return "adult";
      return "unknown";
    },
  ).catch(() => "unknown" as const);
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
