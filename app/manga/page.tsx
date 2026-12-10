import type { Metadata } from "next";
import { ContinueReading, LatestUpdates, TabbedShelf, TrendingShelf } from "@/components/MangaHome";
import Row from "@/components/Row";
import AnimeCard from "@/components/AnimeCard";
import { formatLabel, getMangaHome, getMediaByIds, titleOf, type MediaCard } from "@/lib/anilist";
import { cached } from "@/lib/cache";
import { getLatestChapters, type LatestChapter } from "@/lib/manga/mangadex";
import { getLatestItems as getAsuraLatest } from "@/lib/manga/asura";
import { recentlyAdded as atsumaruRecentlyAdded } from "@/lib/manga/atsumaru";
import { bakaRating, coverWorks, fallbackCover } from "@/lib/manga/covers";
import { matchLatest, type LatestItem as ScrapedItem } from "@/lib/manga/latest";
import { getLatestItems as getMangaFireLatest } from "@/lib/manga/mangafire";
import { getLatestItems as getMangaKatanaLatest } from "@/lib/manga/mangakatana";
import { hotChapters, trendingTitles, type FeedCard } from "@/lib/manga/mangabuddy";
import { getLatestItems as getMangaBuddyUkLatest } from "@/lib/manga/mangabuddy1";
import { getLatestItems as getMangaPillLatest } from "@/lib/manga/mangapill";
import { getLatestItems as getWeebCentralLatest } from "@/lib/manga/weebcentral";
import { norm } from "@/lib/manga/text";
import { orFallback } from "@/lib/timeout";

// A scraped source that fails, is blocked, or stalls just adds nothing.
const scraped = (name: string, p: Promise<ScrapedItem[]>) =>
  orFallback(p, 9000, [] as ScrapedItem[], `${name} latest`);

export const metadata: Metadata = { title: "Manga" };

/** An AniList manga as a home-shelf card. */
function card(m: MediaCard, left: string | null = null, right: string | null = null, at: string | null = null): FeedCard {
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
export const dynamic = "force-dynamic";

type Feed = {
  home: Awaited<ReturnType<typeof getMangaHome>>;
  fresh: FeedCard[];
  week: FeedCard[];
  hot: FeedCard[];
};

const EMPTY_FEED: Feed = {
  home: { trending: [], releasing: [], manhwa: [], popular: [], top: [] } as unknown as Feed["home"],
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
function mangaFeed(): Promise<Feed> {
  return cached("manga:home:feed:v8", { fresh: 600, keep: 2 * 86400, persist: (f) => JSON.stringify(f).length < 600_000 }, async () => {
    const [home, mangadex, scrapedItems, week, hot] = await Promise.all([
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
    ]);
    // Newest first, one entry per manga across every source.
    const seen = new Set<number>();
    const latest = [...mangadex, ...scrapedItems.matched]
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
      .filter((l) => !seen.has(l.anilistId) && !!seen.add(l.anilistId));
    const cards = await orFallback(getMediaByIds(latest.map((l) => l.anilistId)), 15000, [] as MediaCard[], "latest manga cards");
    const byId = new Map(cards.map((c) => [c.id, c]));
    // A newly added title (no chapter number) is labelled "New".
    const label = (n: string) => (n ? `Ch. ${n}` : "New");
    const onAniList = latest.flatMap((l) => {
      const m = byId.get(l.anilistId);
      return m ? [{ ...card(m, label(l.number), null, l.at), key: l.chapterId }] : [];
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
    const fresh = [...onAniList, ...fixed].sort((a, b) => Date.parse(b.at ?? "") - Date.parse(a.at ?? ""));
    // An empty feed (every source down) isn't worth keeping: throwing keeps the last good one.
    if (!home.trending.length && !fresh.length) throw new Error("manga home: nothing loaded");
    return { home, fresh, week, hot };
  });
}

export default async function MangaHomePage() {
  const { home, fresh, week, hot } = await mangaFeed().catch(() => EMPTY_FEED);

  // Trending: AniList's for the day; MangaBuddy's for the week, topped up from AniList; for the
  // month, the most popular manga still coming out (no source offers a monthly trending list).
  const day = home.trending.map((m) => card(m, m.chapters ? `${m.chapters} ch` : null));
  const weekNames = new Set(week.map((c) => norm(c.title)));
  const weekCards = [...week, ...day.filter((c) => !weekNames.has(norm(c.title)))].slice(0, 30);
  const month = home.releasing.map((m) => card(m, null, m.averageScore ? `★ ${(m.averageScore / 10).toFixed(1)}` : null));

  return (
    <div className="container page manga-home">
      <ContinueReading />
      <TrendingShelf periods={{ day, week: weekCards, month }} />
      <LatestUpdates fresh={fresh} hot={hot} />
      <TabbedShelf
        tabs={[
          { id: "popular", label: "Popular", items: home.popular },
          { id: "top", label: "Top rated", items: home.top },
          { id: "manhwa", label: "Manhwa", items: home.manhwa },
        ]}
      />
      <Row title="Publishing now" href="/search?type=manga&status=RELEASING">
        {home.releasing.map((m) => (
          <AnimeCard key={m.id} anime={m} />
        ))}
      </Row>
    </div>
  );
}
