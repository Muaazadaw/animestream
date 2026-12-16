import { unstable_noStore as noStore } from "next/cache";
import { cache, Suspense } from "react";
import AnimeCard from "@/components/AnimeCard";
import ContinueWatching from "@/components/ContinueWatching";
import Hero from "@/components/Hero";
import LatestEpisodes from "@/components/LatestEpisodes";
import { getDubEpisodes } from "@/lib/dub";
import Row from "@/components/Row";
import SideList from "@/components/SideList";
import { HeroSkeleton, HomeLatestSkeleton, HomeRowsSkeleton } from "@/components/Skeletons";
import { getHome } from "@/lib/anilist";
import { heroSlides } from "@/lib/home";

// Five minutes; the Worker's 10-minute task opens this page too (custom-worker.ts), so it is rebuilt without waiting for a visitor.
export const revalidate = 300;

// One AniList request per render, shared by the sections below.
const homeData = cache(getHome);

// The page is sent at once with placeholders (components/Skeletons); the banner and the rows
// each replace theirs as soon as their data is ready, instead of the whole page waiting.
export default function HomePage() {
  return (
    <>
      <Suspense fallback={<HeroSkeleton />}>
        <HomeHero />
      </Suspense>
      <div className="container home">
        <ContinueWatching />
        {/* Two independent sections: Latest Episodes appears as soon as its own data (and the Dub
            list) is ready, without holding back the poster rows below it. */}
        <Suspense fallback={<HomeLatestSkeleton />}>
          <HomeLatest />
        </Suspense>
        <Suspense fallback={<HomeRowsSkeleton />}>
          <HomeRows />
        </Suspense>
      </div>
    </>
  );
}

/**
 * The home data, or null when AniList can't be reached (rate limits mostly). Then this render
 * isn't kept, so the next visit tries again instead of the page staying empty for 15 minutes.
 */
async function homeOrNull() {
  try {
    return await homeData();
  } catch (e) {
    console.warn("[home] AniList unavailable:", String(e).slice(0, 120));
    noStore();
    return null;
  }
}

async function HomeHero() {
  const home = await homeOrNull();
  if (!home) return null;
  const items = await heroSlides(home.trending).catch(() => []);
  // A build without TMDB's key can only find AniList's banner and a plain text title. Rather than
  // freeze those slides into the deployed HTML (where they stay until the page is re-rendered, and
  // where they look like a broken header), let the Worker render this page instead.
  if (items.length > 0 && items.every((s) => !s.logo) && process.env.NEXT_PHASE === "phase-production-build") {
    console.warn(`[hero] no title logo for any of ${items.length} slides at build time: rendering this page on demand`);
    noStore();
  }
  return <Hero items={items} />;
}

async function HomeLatest() {
  // The Dub list is read from the cache while the home data is; it only waits for the home data when it has to be rebuilt.
  const [home, dubItems] = await Promise.all([
    homeOrNull(),
    getDubEpisodes(async () => {
      const h = await homeOrNull();
      return h ? [...h.latest.map((l) => l.media), ...h.season, ...h.trending, ...h.topAiring] : [];
    }).catch(() => []),
  ]);
  if (!home) return <p className="empty home__offline">Couldn&apos;t load the latest shows right now. Refresh in a moment.</p>;
  return (
    // Latest Episodes, with Top Airing and Upcoming beside it on wide screens (below it on narrow ones).
    <div className="home__split">
      <LatestEpisodes items={home.latest} dubItems={dubItems} />
      <aside className="home__lists">
        <SideList title="Top Airing" items={home.topAiring} />
        <SideList title="Upcoming" items={home.upcomingSoon} upcoming />
      </aside>
    </div>
  );
}

async function HomeRows() {
  const home = await homeOrNull();
  // The offline message belongs to the section above; this one just stays empty if AniList is down.
  if (!home) return null;
  return (
    <>
      <Row title={`Popular this season · ${home.seasonLabel}`} href="/trending" size="md">
        {home.season.map((m) => (
          <AnimeCard
            key={m.id}
            anime={m}
            badge={m.nextAiringEpisode ? `EP ${m.nextAiringEpisode.episode - 1}` : undefined}
          />
        ))}
      </Row>
      <Row title="Upcoming next season" href="/search?status=NOT_YET_RELEASED" size="sm">
        {home.upcoming.map((m) => (
          <AnimeCard key={m.id} anime={m} badge="Soon" />
        ))}
      </Row>
      <Row title="Top Rated" href="/search?sort=SCORE_DESC" size="lg">
        {home.top.map((m, i) => (
          <AnimeCard key={m.id} anime={m} badge={`#${i + 1}`} />
        ))}
      </Row>
    </>
  );
}
