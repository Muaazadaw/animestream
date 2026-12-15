import type { Metadata } from "next";
import { cache, Suspense } from "react";
import { ContinueReading, LatestUpdates, TabbedShelf, TrendingShelf } from "@/components/MangaHome";
import Row from "@/components/Row";
import AnimeCard from "@/components/AnimeCard";
import { MangaShelfSkeleton } from "@/components/Skeletons";
import { card, EMPTY_FEED, mangaFeed, type Feed } from "@/lib/manga/feed";
import { norm } from "@/lib/manga/text";

export const metadata: Metadata = { title: "Manga" };
// Rendered per visit, never baked at build: `next build` reads the cache without refreshing it, so a
// prerendered copy froze Latest Updates at whatever feed the build found (hours old) until the edge
// copy was re-rendered. The feed itself stays cached (Redis, 10 minutes, rebuilt by the 15-minute
// cron) and the shelves still stream in behind their skeletons, so a visit doesn't wait on scraping.
export const dynamic = "force-dynamic";

// One feed read per render, shared by the sections below (AniList is rate limited).
const feedData = cache(mangaFeed);

async function feedOrNull(): Promise<Feed> {
  try {
    return await feedData();
  } catch (e) {
    console.warn("[manga] feed unavailable:", String(e).slice(0, 120));
    return EMPTY_FEED;
  }
}

// The page shell (and Continue Reading, which is local-only) appears at once; each shelf fills in
// as the feed is ready instead of the whole page waiting on one await (components/Skeletons).
export default function MangaHomePage() {
  return (
    <div className="container page manga-home">
      <h1 className="sr-only">Manga</h1>
      <ContinueReading />
      <Suspense fallback={<MangaShelfSkeleton title="Trending" tabs={3} />}>
        <MangaTrending />
      </Suspense>
      <Suspense fallback={<MangaShelfSkeleton title="Latest Updates" tabs={3} />}>
        <MangaLatest />
      </Suspense>
      <Suspense fallback={<MangaShelfSkeleton title="Popular" tabs={3} />}>
        <MangaRows />
      </Suspense>
    </div>
  );
}

async function MangaTrending() {
  const { home, week } = await feedOrNull();
  // Trending: AniList's for the day; MangaBuddy's for the week, topped up from AniList; for the
  // month, the most popular manga still coming out (no source offers a monthly trending list).
  const day = home.trending.map((m) => card(m, m.chapters ? `${m.chapters} ch` : null));
  const weekNames = new Set(week.map((c) => norm(c.title)));
  const weekCards = [...week, ...day.filter((c) => !weekNames.has(norm(c.title)))].slice(0, 30);
  const month = home.releasing.map((m) => card(m, null, m.averageScore ? `★ ${(m.averageScore / 10).toFixed(1)}` : null));
  return <TrendingShelf periods={{ day, week: weekCards, month }} />;
}

async function MangaLatest() {
  const { fresh, hot } = await feedOrNull();
  return <LatestUpdates fresh={fresh} hot={hot} />;
}

async function MangaRows() {
  const { home } = await feedOrNull();
  return (
    <>
      <TabbedShelf
        tabs={[
          { id: "popular", label: "Popular", items: home.popular },
          { id: "top", label: "Top rated", items: home.top },
          { id: "new", label: "New", items: home.fresh },
        ]}
      />
      <Row title="Publishing now" href="/search?type=manga&status=RELEASING" size="md">
        {home.releasing.map((m) => (
          <AnimeCard key={m.id} anime={m} />
        ))}
      </Row>
    </>
  );
}
