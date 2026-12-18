import { formatLabel, getMangaHome, getMediaByIds, titleOf, type MediaCard } from "@/lib/anilist";
import { cached, peekCache, refreshCache } from "@/lib/cache";
import { getLatestChapters, type LatestChapter } from "@/lib/manga/mangadex";
import { getLatestItems as getAsuraLatest } from "@/lib/manga/asura";
import { recentNovels, recentlyAdded as atsumaruRecentlyAdded } from "@/lib/manga/atsumaru";
import { bakaRating, coverWorks, fallbackCover } from "@/lib/manga/covers";
import { matchLatest, type LatestItem as ScrapedItem } from "@/lib/manga/latest";
import { getLatestItems as getMangaFireLatest } from "@/lib/manga/mangafire";
import { getLatestItems as getMangaKatanaLatest } from "@/lib/manga/mangakatana";
import { hotChapters, trendingTitles, type FeedCard } from "@/lib/manga/mangabuddy";
import { getLatestItems as getMangaBuddyUkLatest } from "@/lib/manga/mangabuddy1";
import { getLatestItems as getMangaPillLatest } from "@/lib/manga/mangapill";
import { getLatestItems as getWeebCentralLatest } from "@/lib/manga/weebcentral";
import { latestWebNovels } from "@/lib/manga/webnovels";
import { norm } from "@/lib/manga/text";
import { orFallback } from "@/lib/timeout";

// A scraped source that fails, is blocked, or stalls just adds nothing.
const scraped = (name: string, p: Promise<ScrapedItem[]>) =>
  orFallback(p, 9000, [] as ScrapedItem[], `${name} latest`);

/** An AniList manga as a home-shelf card. */
export function card(m: MediaCard, left: string | null = null, right: string | null = null, at: string | null = null): FeedCard {
  const type = formatLabel(m);
  return {
    key: `al-${m.id}`,
    href: `/manga/${m.id}`,
    title: titleOf(m.title),
    cover: m.coverImage.large,
    type: type === "Manhwa" || type === "Manhua" ? type : "Manga",
    left,
    right,
    at,
  };
}
// This page scrapes several manga sites, so it must not be frozen at build
// time: one slow source would fail the whole deploy. It renders on demand and
// every lookup has a deadline (lib/timeout.ts).

export type Feed = {
  home: Awaited<ReturnType<typeof getMangaHome>>;
  fresh: FeedCard[];
  week: FeedCard[];
  hot: FeedCard[];
};

export const EMPTY_FEED: Feed = {
  home: { trending: [], releasing: [], fresh: [], popular: [], top: [] } as unknown as Feed["home"],
  fresh: [],
  week: [],
  hot: [],
};

/**
 * Everything the shelves show. Latest Updates → New combines MangaDex, Asura, MangaKatana,
 * MangaPill, MangaBuddy UK, WeebCentral, MangaFire and Atsumaru's newly added titles; ones AniList doesn't have keep a
 * card of their own that opens their page here (lib/manga/external). Gathering it all takes several
 * sites and up to ~20 s, so it's built once
 * and cached (lib/cache.ts): fresh for 10 minutes, then the old feed is shown at once while a
 * new one is built in the background. Only the very first visit waits.
 */
const FEED_KEY = "manga:home:feed:v12";
const FEED_OPTIONS = { fresh: 600, keep: 2 * 86400, persist: (f: Feed) => JSON.stringify(f).length < 600_000 };

async function buildFeed(): Promise<Feed> {
  {
    const [home, mangadex, scrapedItems, week, hot, novels, webNovels] = await Promise.all([
      orFallback(getMangaHome(), 20000, EMPTY_FEED.home, "manga home"),
      orFallback(getLatestChapters(63), 10000, [] as LatestChapter[], "mangadex latest"),
      Promise.all([
        scraped("asura", getAsuraLatest()),
        scraped("mangakatana", getMangaKatanaLatest()),
        scraped("mangapill", getMangaPillLatest()),
        scraped("mangabuddy uk", getMangaBuddyUkLatest()),
        scraped("weebcentral", getWeebCentralLatest()),
        scraped("mangafire", getMangaFireLatest()),
        scraped("atsumaru", atsumaruRecentlyAdded()),
      ]).then((lists) => matchLatest(lists.flat())),
      orFallback(trendingTitles("week"), 9000, [] as FeedCard[], "mangabuddy trending"),
      orFallback(hotChapters(), 9000, [] as FeedCard[], "mangabuddy hot"),
      orFallback(recentNovels(), 9000, [] as Awaited<ReturnType<typeof recentNovels>>, "atsumaru novels"),
      orFallback(latestWebNovels(), 9000, [] as Awaited<ReturnType<typeof latestWebNovels>>, "freewebnovel latest"),
    ]);
    // Newest first, one entry per manga across every source.
    const seen = new Set<number>();
    const latest = [...mangadex, ...scrapedItems.matched]
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
      .filter((l) => !seen.has(l.anilistId) && !!seen.add(l.anilistId));
    // Cards the last feed already had are reused, so AniList (through the shared, often busy proxy) is only asked
    // about titles it hasn't shown yet: asking for all ~90 every time ran past the deadline and left the
    // shelf with no AniList title at all. shortcut: a reused card keeps its title and cover while it stays in the feed.
    const known = new Map<number, FeedCard>();
    for (const c of (await peekCache<Feed>(FEED_KEY, FEED_OPTIONS.keep).catch(() => null))?.fresh ?? []) {
      const id = Number(c.href.match(/^\/manga\/(\d+)$/)?.[1]);
      if (id) known.set(id, c);
    }
    // One request per rebuild, newest first; the rest are looked up on the next ones.
    const unknown = latest.map((l) => l.anilistId).filter((id) => !known.has(id)).slice(0, 50);
    const cards = await orFallback(getMediaByIds(unknown), 25000, [] as MediaCard[], "latest manga cards");
    for (const m of cards) known.set(m.id, card(m));
    // A newly added title (no chapter number) is labelled "New".
    const label = (n: string) => (n ? `Ch. ${n}` : "New");
    const onAniList = latest.flatMap((l) => {
      const c = known.get(l.anilistId);
      return c ? [{ ...c, key: l.chapterId, left: label(l.number), right: null, at: l.at }] : [];
    });
    const elsewhere: FeedCard[] = scrapedItems.unmatched.map((i) => ({
      key: i.chapterId,
      href: `/manga/${i.key}`,
      title: i.names[0],
      cover: i.cover ?? null,
      type: i.type === "Manhwa" || i.type === "Manhua" ? i.type : "Manga",
      left: label(i.number),
      right: null,
      at: i.at,
    }));
    // A source's cover address that doesn't load (MangaBuddy UK has many) is swapped for the
    // title's cover on MangaBaka / MangaUpdates, looked up once per name and kept.
    // MangaBuddy UK doesn't mark its adult titles, so one that no database calls safe is dropped (adult search only).
    const fixed = await orFallback(
      Promise.all(
        elsewhere.map(async (c, n) => {
          if (c.href.startsWith("/manga/mu-") && (await bakaRating(c.title)) !== "safe") return null;
          if (await coverWorks(c.cover)) return c;
          // Only the first few lookups per rebuild: the rest are picked up on the next ones.
          const cover = n < 40 ? await fallbackCover(c.title) : null;
          return cover ? { ...c, cover } : c;
        }),
      ),
      9000,
      // (if this is too slow, MangaBuddy UK's unrated titles are left out rather than shown unchecked)
      elsewhere.filter((c) => !c.href.startsWith("/manga/mu-")) as (FeedCard | null)[],
      "fallback covers",
    ).then((list) => list.filter((c): c is FeedCard => !!c));
    // Light novels: their own cards (never matched to AniList manga of the same name), shown under Type → Novel.
    const novelCards: FeedCard[] = novels.map((n) => ({ key: `novel-${n.key}`, href: `/manga/${n.key}`, title: n.title, cover: n.cover, type: "Novel", left: `${n.chapters} ch.`, right: null, at: n.at }));
    // FreeWebNovel has no times on its list, so these are dated by their place in it (newest first), a minute apart.
    const built = Date.now();
    const webCards: FeedCard[] = webNovels.map((n, i) => ({ key: `novel-${n.key}`, href: `/manga/${n.key}`, title: n.title, cover: n.cover, type: "Novel", left: `${n.chapters} ch.`, right: null, at: new Date(built - i * 60_000).toISOString() }));
    const fresh = [...onAniList, ...fixed, ...novelCards, ...webCards].sort((a, b) => Date.parse(b.at ?? "") - Date.parse(a.at ?? ""));
    // An empty feed (every source down) isn't worth keeping: throwing keeps the last good one.
    if (!home.trending.length && !fresh.length) throw new Error("manga home: nothing loaded");
    return { home, fresh, week, hot };
  }
}

export function mangaFeed(): Promise<Feed> {
  return cached(FEED_KEY, FEED_OPTIONS, buildFeed);
}

/** Build the feed now, whatever the cache says (the 15-minute scheduled check), and store it. */
export function refreshMangaFeed(): Promise<Feed> {
  return refreshCache(FEED_KEY, FEED_OPTIONS, buildFeed);
}
