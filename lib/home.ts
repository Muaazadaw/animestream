// The home page's slow, shared data, kept in one place so the page and the scheduled warm-up (app/api/manga/refresh)
// fill the same cache entries. Server only.

import type { HeroItem } from "@/components/Hero";
import { airedEpisodes, getHome, plainText, titleOf } from "@/lib/anilist";
import { cached } from "@/lib/cache";
import { getDubEpisodes } from "@/lib/dub";
import { getShowArt } from "@/lib/extras";
import { picture } from "@/lib/pictures";
import { artworkUrl, warmHomePictures } from "./warm";

type Trending = Awaited<ReturnType<typeof getHome>>["trending"];

/**
 * The hero slides: the trending shows with a wide picture, each with the sharpest one there is
 * (TMDB's or TVDB's full-size backdrop; AniList's 400 px-tall banner only when neither has
 * one) and an English title logo from TMDB where there is one. Cached: fresh for 30 minutes, then refreshed in the background
 * while the old slides are shown.
 */
export function heroSlides(trending: Trending): Promise<HeroItem[]> {
  // A slide set where TMDB didn't answer for some show (no title logo) is looked at again after 5 minutes
  // instead of half an hour, so a passing TMDB hiccup doesn't leave AniList's banner and plain text up.
  return cached("home:hero:v11", { fresh: 1800, freshFor: (s) => (s.every((x) => x.logo) ? 1800 : 300), keep: 3 * 86400 }, async () => {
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

/** Fills the home page's caches (hero slides and their pictures, the Dub list and a batch of row covers; the home data on the way), so a visit never waits for them. */
export async function warmHome() {
  const home = await getHome();
  const slides = await heroSlides(home.trending).catch(() => []);
  // The hero's backdrop and title logo are the biggest pictures on the page. They go through
  // /api/cover too, so warming them here means the first visitor in a location isn't the one
  // waiting on TMDB or TheTVDB for the picture at the top of the screen.
  const slidePictures = slides
    .slice(0, 3)
    .flatMap((s) => [s.banner, s.logo])
    .map(artworkUrl)
    .filter((u): u is string => !!u);
  await Promise.allSettled([
    Promise.allSettled(slidePictures.map((u) => picture(u))),
    getDubEpisodes([...home.latest.map((l) => l.media), ...home.season, ...home.trending, ...home.topAiring]),
    // A few covers per run: the browser's own requests then find them already cached.
    warmHomePictures(),
  ]);
}
