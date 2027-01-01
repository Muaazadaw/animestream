// Everything the watch page needs about one title, assembled in one place: the show, its episodes
// on every server, episode titles/stills, the player's backdrop and the season list.
//
// This lives outside the page so the page can be a thin shell that renders at once, while the
// browser asks /api/watch/<id> for this. Slow providers are given a short deadline and keep
// loading in the background (their answers are cached), so a cold title opens quickly instead of
// holding the page behind a spinner for six seconds.

import { getAnime, getSeasonChain, prettyEnum, titleOf, type MediaCard, type MediaDetail } from "./anilist";
import type { SideMedia } from "@/components/SideMediaList";
import { getEpisodeMeta, getShowArt, type EpisodeMeta } from "./extras";
import { episodesWithin, toAnimeRef, type Audio } from "./sources";
import { background, cached } from "./cache";
import { raceTimeout, withTimeout } from "./timeout";

export type Season = { id: number; title: string; cover: string | null; label: string; year: number | null; current?: boolean };

/** The episodes that can be downloaded as a video file, by version. */
export type FileEpisodes = Record<Audio, number[]>;

/** A provider's episode list as the client receives it: numbers, plus the dubbed ones. Titles,
 * stills and synopses travel in `meta`, so a 1,000-episode show stays a fraction of the size. */
export type WireProvider = { id: string; name: string; audio: Audio[]; tags: string[]; numbers: number[]; dubs?: number[]; files?: FileEpisodes };

export type WatchData = {
  anime: {
    id: number;
    title: string;
    cover: string | null;
    banner: string | null;
    format: string | null;
    episodes: number | null;
    season: string | null;
    seasonYear: number | null;
    nextAiring: { episode: number; airingAt: number } | null;
  };
  related: SideMedia[];
  recommendations: SideMedia[];
  providers: WireProvider[];
  /** True when some servers, or the episode names and stills, are still on their way: the page asks again shortly to add them. */
  partial: boolean;
  meta: Record<number, EpisodeMeta>;
  art: { backdrop: string | null; logo: string | null };
  seasons: Season[];
};

/** How long the page waits for the episode lists before showing what is ready. */
const LISTS_MS = 4000;
/** Servers get this long to answer before the player starts with the ones that did. */
const LISTS_BUDGET_MS = 1200;
/** Episode titles, stills and the player's backdrop are nice to have: never hold the page for them. */
const EXTRAS_MS = 2200;
/** Walking prequels/sequels is a nicety too. */
const SEASONS_MS = 4000;

function side(n: MediaCard, relation?: string): SideMedia {
  return {
    id: n.id,
    title: titleOf(n.title),
    cover: n.coverImage.large,
    banner: n.bannerImage,
    format: n.format,
    status: n.status,
    year: n.seasonYear,
    episodes: n.episodes,
    score: n.averageScore,
    relation: relation ? prettyEnum(relation) : null,
  };
}

function seasonList(m: MediaDetail, chain: Awaited<ReturnType<typeof getSeasonChain>>): Season[] {
  // No full list (AniList slow): the direct prequels and sequels, so the panel never disappears.
  const neighbours = (type: string) => m.relations.edges.filter((e) => e.node.type === "ANIME" && e.relationType === type).map((e) => e.node);
  const known = chain.some((c) => c.id === m.id) ? chain : [...neighbours("PREQUEL"), m, ...neighbours("SEQUEL")];
  const ordered = known.map((c) => ({
    id: c.id,
    title: titleOf(c.title),
    // The poster: every season has one and it reads as that season (banners are often pale crops or missing).
    cover: c.coverImage?.extraLarge ?? c.coverImage?.large ?? c.bannerImage ?? null,
    format: c.format,
    year: c.seasonYear ?? null,
    ...(c.id === m.id ? { current: true } : {}),
  }));
  // "Season 1, Season 2…" for series; "Movie", "OVA"… for the rest.
  let seasonNo = 0;
  return ordered.map(({ format, ...s }) => ({
    ...s,
    label:
      format === "TV" || format === "TV_SHORT" || format === "ONA"
        ? `Season ${++seasonNo}`
        : prettyEnum(format) || "Special",
  }));
}

function toWire(providers: Awaited<ReturnType<typeof episodesWithin>>["providers"]): WireProvider[] {
  return providers.map((p) => {
    const dubs = p.episodes.filter((e) => e.dub).map((e) => e.number);
    const withFile = (audio: Audio) => p.episodes.filter((e) => e.files?.includes(audio)).map((e) => e.number);
    return {
      id: p.id,
      name: p.name,
      audio: p.audio,
      tags: p.tags,
      numbers: p.episodes.map((e) => e.number),
      ...(dubs.length ? { dubs } : {}),
      ...(p.episodes.some((e) => e.files) ? { files: { sub: withFile("sub"), dub: withFile("dub") } } : {}),
    };
  });
}

/** The watch page's data, or null when AniList doesn't know the id. */
export async function getWatchData(id: number): Promise<WatchData | null> {
  // A stalled proxy must fail quickly so the browser can retry, not hold this answer for 25s.
  const m = await withTimeout(getAnime(id), 7000, "watch anime");
  if (!m) return null;

  // The whole season list is kept (a franchise takes several AniList requests to walk), and keeps being
  // built after the answer is sent if it didn't finish in time, so the next visit has it.
  const chainJob = cached(`seasons:v1:${m.id}`, { fresh: 86400, keep: 7 * 86400, persist: (c) => c.length > 0 }, () => getSeasonChain(m));
  background(chainJob);
  const [batch, meta, art, chain] = await Promise.all([
    raceTimeout(episodesWithin(toAnimeRef(m), LISTS_BUDGET_MS), LISTS_MS, "episode lists"),
    raceTimeout(getEpisodeMeta(m), EXTRAS_MS, "episode details"),
    raceTimeout(getShowArt(m), EXTRAS_MS, "show art"),
    raceTimeout(chainJob, SEASONS_MS, "seasons"),
  ]);

  // Prequels and sequels first, then specials, side stories and the rest.
  const order = (t: string) => (t === "PREQUEL" ? 0 : t === "SEQUEL" ? 1 : 2);
  const related = m.relations.edges
    .filter((e) => e.node.type === "ANIME")
    .sort((a, b) => order(a.relationType) - order(b.relationType))
    .map((e) => side(e.node, e.relationType));
  const recommendations = m.recommendations.nodes
    .map((n) => n.mediaRecommendation)
    .filter((r): r is MediaCard => !!r)
    .slice(0, 10)
    .map((r) => side(r));

  return {
    anime: {
      id: m.id,
      title: titleOf(m.title),
      cover: m.coverImage.large,
      banner: m.bannerImage,
      format: m.format,
      episodes: m.episodes,
      season: m.season,
      seasonYear: m.seasonYear,
      nextAiring: m.nextAiringEpisode ?? null,
    },
    related,
    recommendations,
    providers: toWire(batch?.providers ?? []),
    partial: !batch?.complete || !meta,
    meta: meta ?? {},
    art: art ?? { backdrop: m.bannerImage ?? m.coverImage.extraLarge ?? null, logo: null },
    seasons: seasonList(m, chain ?? []),
  };
}

/** Just the servers, for the page's quiet second look after it has started playing, plus the episode names and stills if it has none yet. */
export async function getWatchServers(id: number, withMeta = false): Promise<{ providers: WireProvider[]; partial: boolean; meta?: Record<number, EpisodeMeta> } | null> {
  const m = await withTimeout(getAnime(id), 7000, "watch anime");
  if (!m) return null;
  const [batch, meta] = await Promise.all([
    raceTimeout(episodesWithin(toAnimeRef(m), LISTS_BUDGET_MS), LISTS_MS, "episode lists"),
    withMeta ? raceTimeout(getEpisodeMeta(m), LISTS_MS, "episode details") : null,
  ]);
  return { providers: toWire(batch?.providers ?? []), partial: !batch?.complete, ...(meta ? { meta } : {}) };
}
