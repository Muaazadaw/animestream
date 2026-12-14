import type { Metadata } from "next";
import { ContinueReading, LatestUpdates, TabbedShelf, TrendingShelf } from "@/components/MangaHome";
import Row from "@/components/Row";
import AnimeCard from "@/components/AnimeCard";
import { card, EMPTY_FEED, mangaFeed } from "@/lib/manga/feed";
import { norm } from "@/lib/manga/text";

export const metadata: Metadata = { title: "Manga" };
// Rendered on demand (the feed scrapes several sites and every lookup has a deadline).
export const dynamic = "force-dynamic";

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
      <h1 className="sr-only">Manga</h1>
      <ContinueReading />
      <TrendingShelf periods={{ day, week: weekCards, month }} />
      <LatestUpdates fresh={fresh} hot={hot} />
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
    </div>
  );
}
