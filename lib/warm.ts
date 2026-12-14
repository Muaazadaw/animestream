// Keep the home rows' artwork warm: a scheduled run fetches a different slice of the covers the
// page shows, so they are already in Redis (and the edge cache of the location that ran it) when
// a visitor opens the site. Without this the first visit still waits on AniList's slow CDN for
// every card; with it, rows paint with their pictures instead of flat colour blocks.

import { getHome } from "./anilist";
import { picture } from "./pictures";

/** How many covers one run fetches: each costs a Redis read and, when missing, a relay fetch. */
const BATCH = 12;

/** The 5-minute picture cron warms a bigger slice: Redis reads, and relay fetches while healing. */
export const PICTURE_CRON_BATCH = 30;

/** The original address behind an artwork URL (rewritten or not), or null when it isn't artwork. */
export function artworkUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  if (url.startsWith("/api/cover?u=")) {
    try {
      return new URL(url, "https://mayoi.co").searchParams.get("u");
    } catch {
      return null;
    }
  }
  // A direct artwork address (an answer read before it was rewritten, or a card from a source that
  // already points at the CDN). Only the addresses /api/cover serves, so nothing else is warmed.
  if (url.startsWith("https://s4.anilist.co/file/anilistcdn/")) return url;
  // TMDB's full-size backdrops are left direct (lib/images.ts), so warming one would fill Redis
  // with a picture nothing asks this route for.
  if (url.startsWith("https://image.tmdb.org/t/p/") && !url.startsWith("https://image.tmdb.org/t/p/original/")) return url;
  if (url.startsWith("https://artworks.thetvdb.com/banners/")) return url;
  return null;
}

/** Fetch a rotating batch of the home page's AniList artwork. Returns how many were asked for. */
export async function warmHomePictures(batch = BATCH): Promise<number> {
  const home = await getHome().catch(() => null);
  if (!home) return 0;

  const cards = [
    ...home.trending,
    ...home.season,
    ...home.upcoming,
    ...home.latest.map((l) => l.media),
    ...home.top,
    ...home.popular,
    ...home.topAiring,
    ...home.upcomingSoon,
  ];
  const urls = [
    ...new Set(
      cards
        .flatMap((m) => [m.coverImage.extraLarge, m.coverImage.large, m.bannerImage])
        .map(artworkUrl)
        .filter((u): u is string => !!u),
    ),
  ];
  if (!urls.length) return 0;

  // Each 5-minute slot moves on by one batch, so every row is covered within a few hours.
  const slot = Math.floor(Date.now() / (5 * 60 * 1000));
  const start = (slot * batch) % urls.length;
  const slice = urls.slice(start, start + batch);
  if (slice.length < batch) slice.push(...urls.slice(0, batch - slice.length));

  await Promise.allSettled(slice.map((u) => picture(u)));
  return slice.length;
}
