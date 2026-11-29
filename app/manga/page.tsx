import type { Metadata } from "next";
import { ContinueReading, LatestUpdates, TabbedShelf, TrendingShelf } from "@/components/MangaHome";
import Row from "@/components/Row";
import AnimeCard from "@/components/AnimeCard";
import { formatLabel, getMangaHome, getMediaByIds, titleOf, type MediaCard } from "@/lib/anilist";
import { getLatestChapters, type LatestChapter } from "@/lib/manga/mangadex";
import { getLatestItems as getAsuraLatest } from "@/lib/manga/asura";
import { matchLatest, type LatestItem as ScrapedItem } from "@/lib/manga/latest";
import { getLatestItems as getMangaKatanaLatest } from "@/lib/manga/mangakatana";
import { hotChapters, trendingTitles, type FeedCard } from "@/lib/manga/mangabuddy";
import { getLatestItems as getMangaPillLatest } from "@/lib/manga/mangapill";
import { norm } from "@/lib/manga/text";

// A scraped source that fails or is blocked just adds nothing.
const scraped = (name: string, p: Promise<ScrapedItem[]>) =>
  p.catch((e) => (console.error(`[manga] ${name} latest`, e), [] as ScrapedItem[]));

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
export const revalidate = 300;

export default async function MangaHomePage() {
  const [home, mangadex, scrapedItems, week, hot] = await Promise.all([
    getMangaHome(),
    getLatestChapters(63).catch(() => [] as LatestChapter[]),
    Promise.all([
      scraped("asura", getAsuraLatest()),
      scraped("mangakatana", getMangaKatanaLatest()),
      scraped("mangapill", getMangaPillLatest()),
    ]).then((lists) => matchLatest(lists.flat())),
    trendingTitles("week").catch(() => [] as FeedCard[]),
    hotChapters().catch(() => [] as FeedCard[]),
  ]);
  // Newest first, one entry per manga across every source.
  const seen = new Set<number>();
  const latest = [...mangadex, ...scrapedItems]
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .filter((l) => !seen.has(l.anilistId) && !!seen.add(l.anilistId));
  const cards = await getMediaByIds(latest.map((l) => l.anilistId)).catch(() => []);
  const byId = new Map(cards.map((c) => [c.id, c]));
  const fresh = latest.flatMap((l) => {
    const m = byId.get(l.anilistId);
    return m ? [{ ...card(m, `Ch. ${l.number}`, null, l.at), key: l.chapterId }] : [];
  });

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
