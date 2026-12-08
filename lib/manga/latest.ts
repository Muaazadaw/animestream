// Latest chapters from the scraped sources, matched to AniList by exact title. Server only.

import { searchMangaTitle } from "../anilist";
import { background } from "../cache";
import { hasRedis, redisClient } from "../redis";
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

// Main title → AniList id (null: no exact match), remembered for this server's life and, so a
// recycled Worker isolate doesn't start from nothing, in Redis too (two hashes: titles found on
// AniList are kept a month, "not on AniList" answers three days in case it gets added).
const matched = new Map<string, number | null>();
const FOUND = "manga:titlematch:found:v1";
const MISSING = "manga:titlematch:missing:v1";
let bookLoaded = 0;

/** Fills `matched` from Redis (at most once a minute per isolate). */
async function loadBook() {
  if (!hasRedis() || Date.now() - bookLoaded < 60_000) return;
  bookLoaded = Date.now();
  try {
    const r = redisClient();
    const [found, missing] = await Promise.all([r.hgetall<Record<string, number>>(FOUND), r.hgetall<Record<string, number>>(MISSING)]);
    for (const name of Object.keys(missing ?? {})) if (!matched.has(name)) matched.set(name, null);
    for (const [name, id] of Object.entries(found ?? {})) if (Number(id) > 0) matched.set(name, Number(id));
  } catch {
    // Redis unavailable: lookups simply start from what this isolate knows
  }
}

/** Remembers one lookup's answer in Redis for other isolates. */
function saveMatch(name: string, id: number | null) {
  if (!hasRedis()) return;
  const r = redisClient();
  const [hash, days] = id ? [FOUND, 30] : [MISSING, 3];
  background(
    Promise.all([r.hset(hash, { [name]: id ?? 0 }), r.expire(hash, days * 86400)]).catch(() => {}),
  );
}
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
  await loadBook();
  // Unknown titles are looked up one at a time, newest first, until the budget runs out
  // or AniList refuses; the rest wait for a later call.
  let budget = LOOKUPS_PER_CALL;
  const seen = new Set<number>();
  const seenNames = new Set<string>();
  const out: LatestChapter[] = [];
  const unmatched: LatestItem[] = [];
  for (const item of sorted) {
    const key = item.names[0];
    // A title not looked up yet (the budget ran out, or AniList is busy) that has a page of its
    // own here is shown with that page for now, instead of vanishing until a later feed finds it.
    let pending = false;
    if (!matched.has(key)) {
      const hits = budget-- > 0 ? await searchMangaTitle(key).catch(() => null) : null;
      if (!hits) {
        if (budget > 0) budget = 0;
        pending = true;
      } else {
        const want = new Set(item.names.map(norm));
        const id = hits.find((m) => m.names.some((n) => want.has(norm(n))))?.id ?? null;
        matched.set(key, id);
        saveMatch(key, id);
      }
    }
    const id = pending ? null : matched.get(key);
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
