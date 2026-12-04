// Latest chapters from the scraped sources, matched to AniList by exact title. Server only.

import { searchMangaTitle } from "../anilist";
import type { LatestChapter } from "./mangadex";
import { norm } from "./text";

/**
 * A new chapter (or newly added title) as a source lists it: the manga's names (main title
 * first). `key` is the title's page on this site when it isn't on AniList (see external.ts);
 * `number` is empty for a newly added title rather than a chapter.
 */
export type LatestItem = {
  names: string[];
  chapterId: string;
  number: string;
  at: string;
  cover?: string | null;
  key?: string | null;
  /** "Manga", "Manhwa" or "Manhua", for the Type filter. */
  type?: string | null;
};

// Main title → AniList id (null: no exact match), remembered for this server's life.
const matched = new Map<string, number | null>();
// New lookups allowed per call, shared by every source. AniList's answers are cached (see
// anilist-cache), so only titles nobody has looked up yet reach AniList; the rest of a cold
// feed fills in over the next few refreshes.
const LOOKUPS_PER_CALL = 12;

/**
 * Newest first, one per manga: `matched` for items whose manga has an AniList entry with one of
 * the same names, `unmatched` for the ones AniList doesn't have that have a page of their own here.
 */
export async function matchLatest(items: LatestItem[]): Promise<{ matched: LatestChapter[]; unmatched: LatestItem[] }> {
  const sorted = [...items].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  // Unknown titles are looked up one at a time, newest first, until the budget runs out
  // or AniList refuses; the rest wait for a later call.
  let budget = LOOKUPS_PER_CALL;
  const seen = new Set<number>();
  const seenNames = new Set<string>();
  const out: LatestChapter[] = [];
  const unmatched: LatestItem[] = [];
  for (const item of sorted) {
    const key = item.names[0];
    if (!matched.has(key)) {
      if (budget-- <= 0) continue;
      const hits = await searchMangaTitle(key).catch(() => null);
      if (!hits) {
        budget = 0;
        continue;
      }
      const want = new Set(item.names.map(norm));
      matched.set(key, hits.find((m) => m.names.some((n) => want.has(norm(n))))?.id ?? null);
    }
    const id = matched.get(key);
    if (!id) {
      const name = norm(key);
      if (item.key && !seenNames.has(name)) {
        seenNames.add(name);
        unmatched.push(item);
      }
      continue;
    }
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ anilistId: id, number: item.number, chapterId: item.chapterId, at: item.at });
  }
  return { matched: out, unmatched };
}
