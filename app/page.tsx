import { unstable_noStore as noStore } from "next/cache";
import { cache, Suspense } from "react";
import AnimeCard from "@/components/AnimeCard";
import ContinueWatching from "@/components/ContinueWatching";
import Hero, { type HeroItem } from "@/components/Hero";
import LatestEpisodes from "@/components/LatestEpisodes";
import { getDubEpisodes } from "@/lib/dub";
import Row from "@/components/Row";
import SideList from "@/components/SideList";
import { HeroSkeleton, HomeRowsSkeleton } from "@/components/Skeletons";
import { airedEpisodes, getHome, plainText, titleOf } from "@/lib/anilist";
import { cached } from "@/lib/cache";
import { getShowArt } from "@/lib/extras";

export const revalidate = 900;

type Trending = Awaited<ReturnType<typeof getHome>>["trending"];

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
  return <Hero items={await heroSlides(home.trending).catch(() => [])} />;
}

async function HomeRows() {
  const home = await homeOrNull();
  if (!home) return <p className="empty home__offline">Couldn&apos;t load the latest shows right now. Refresh in a moment.</p>;
  const dubItems = await getDubEpisodes([
    ...home.latest.map((l) => l.media),
    ...home.season,
    ...home.trending,
    ...home.topAiring,
  ]).catch(() => []);
  return (
    <>
      {/* Latest Episodes, with Top Airing and Upcoming beside it on wide screens (below it on narrow ones). */}
      <div className="home__split">
        <LatestEpisodes items={home.latest} dubItems={dubItems} />
        <aside className="home__lists">
          <SideList title="Top Airing" items={home.topAiring} />
          <SideList title="Upcoming" items={home.upcomingSoon} upcoming />
        </aside>
      </div>

      <Row title={`Popular this season · ${home.seasonLabel}`} href="/trending">
        {home.season.map((m) => (
          <AnimeCard
            key={m.id}
            anime={m}
            badge={m.nextAiringEpisode ? `EP ${m.nextAiringEpisode.episode - 1}` : undefined}
          />
        ))}
      </Row>
      <Row title="Upcoming next season" href="/search?status=NOT_YET_RELEASED">
        {home.upcoming.map((m) => (
          <AnimeCard key={m.id} anime={m} badge="Soon" />
        ))}
      </Row>
      <Row title="Top Rated" href="/search?sort=SCORE_DESC">
        {home.top.map((m, i) => (
          <AnimeCard key={m.id} anime={m} badge={`#${i + 1}`} />
        ))}
      </Row>
    </>
  );
}

/**
 * The hero slides: the trending shows with a wide picture, each with the sharpest one there is
 * (TMDB's or TVDB's full-size backdrop; AniList's 400 px-tall banner only when neither has
 * one) and an English title logo from TMDB where there is one. Cached: fresh for 30 minutes, then refreshed in the background
 * while the old slides are shown.
 */
function heroSlides(trending: Trending): Promise<HeroItem[]> {
  // A slide set where TMDB didn't answer for some show (no title logo) is looked at again after 5 minutes
  // instead of half an hour, so a passing TMDB hiccup doesn't leave AniList's banner and plain text up.
  return cached("home:hero:v10", { fresh: 1800, freshFor: (s) => (s.every((x) => x.logo) ? 1800 : 300), keep: 2 * 86400 }, async () => {
    const candidates = trending.slice(0, 15);
    // Each show's TMDB art is cached on its own for a day (getShowArt), so one failed lookup doesn't wipe the rest.
    const art = await Promise.all(candidates.map((m) => getShowArt(m).catch(() => ({ backdrop: null, logo: null }))));
    // Parts of one show (two Steel Ball Run "STAGE" entries) can share TMDB's art: one slide per
    // picture, the more popular part's.
    const seen = new Set<string>();
    const picks = candidates
      .map((m, i) => ({ m, art: art[i], banner: art[i].backdrop ?? m.bannerImage }))
      .filter((p): p is typeof p & { banner: string } => !!p.banner && !seen.has(p.banner) && !!seen.add(p.banner))
      .slice(0, 10);
    return picks.map(({ m, art, banner }) => {
      const eps = m.episodes ?? airedEpisodes(m);
      return {
        id: m.id,
        title: titleOf(m.title),
        banner,
        logo: art.logo,
        cover: m.coverImage.large,
        format: m.format,
        episodes: m.episodes,
        description: plainText(m.description).slice(0, 300),
        chips: [eps ? `${eps} Episodes` : null, m.seasonYear ? String(m.seasonYear) : null, ...m.genres.slice(0, 3)].filter(
          Boolean,
        ) as string[],
        color: m.coverImage.color,
      };
    });
  });
}
