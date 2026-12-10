// Streams from AnimeGG (https://www.animegg.org): hard-subbed MP4s (720p and 360p). Its search lists
// each show with its alternative titles and episode count (no AniList id, so shows are matched by
// title); a series page lists the episodes; an episode page has an /embed/<id> player whose
// `videoSources` are /play/<id>/video.mp4 links. Those redirect to a short-lived file on
// vidcache.net that only answers with AnimeGG's Referer, which a browser on mayoi.co won't send,
// so the video goes through this Worker's HLS route (app/api/hls), which passes MP4s and seeking
// (Range) straight through. It's slower to start and seek than the other servers (~4s), so it's the
// last hard-sub server.

import { cached } from "../cache";
import { hlsLink } from "../hls-link";
import type { AnimeRef, EpisodeInfo, SourceProvider, Stream, StreamSource } from "./types";
import { BROWSER_UA, titleScore, titlesOf } from "./util";

const BASE = "https://www.animegg.org";
const REFERER = `${BASE}/`;

async function get(path: string, revalidate = 0): Promise<string | null> {
  const res = await fetch(path.startsWith("http") ? path : `${BASE}${path}`, {
    headers: { "User-Agent": BROWSER_UA, Referer: REFERER },
    ...(revalidate ? { next: { revalidate } } : { cache: "no-store" as const }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
  return res?.ok ? res.text().catch(() => null) : null;
}

const decode = (s: string) => s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").trim();

type Show = { slug: string; title: string; alts: string[]; eps: number };

/** Shows on a search results page: each is an <a href="/series/<slug>" class="mse"> block. */
function parseSearch(html: string): Show[] {
  const out: Show[] = [];
  for (const block of html.split('<a href="/series/').slice(1)) {
    const slug = block.match(/^([^"]+)" class="mse"/)?.[1];
    const title = block.match(/<h2>([^<]+)<\/h2>/)?.[1];
    if (!slug || !title) continue;
    const alts = (block.match(/Alt Titles\s*:\s*([^<]*)</)?.[1] ?? "").split(",").map(decode).filter(Boolean);
    const eps = Number(block.match(/Episodes:\s*(\d+)/)?.[1] ?? 0);
    out.push({ slug, title: decode(title), alts, eps });
  }
  return out;
}

/**
 * The AnimeGG show for this AniList entry. Ties (seasons with near-identical titles) go to an exact
 * match of a raw title, then to the episode count closest to AniList's.
 */
async function findShow(anime: AnimeRef): Promise<Show | null> {
  const titles = titlesOf(anime);
  const raw = new Set(titles.map((t) => t.trim().toLowerCase()));
  const rank = (s: Show) => {
    const names = [s.title, ...s.alts];
    return {
      s,
      score: Math.max(...names.map((n) => titleScore(n, titles))),
      exact: names.some((n) => raw.has(n.toLowerCase())),
      off: anime.totalEpisodes && s.eps ? Math.abs(anime.totalEpisodes - s.eps) : 99,
    };
  };
  const seen = new Map<string, Show>();
  let best: ReturnType<typeof rank> | undefined;
  for (const title of titles.slice(0, 3)) {
    const html = await get(`/search/?q=${encodeURIComponent(title)}`, 3600);
    // This server is the subbed one: AnimeGG lists each dub as its own show ("… (Dub)"), and with the episode
    // counts being the tie-break it could win and hand back a page with no video.
    for (const show of parseSearch(html ?? "")) if (!/(dub)s*$/i.test(show.title) && !/-dub$/.test(show.slug)) seen.set(show.slug, show);
    best = [...seen.values()].map(rank).sort((a, b) => b.score - a.score || Number(b.exact) - Number(a.exact) || a.off - b.off)[0];
    if (best && best.score === 1 && best.exact) break;
  }
  return best && best.score >= 0.75 ? best.s : null;
}

type Found = { show: Show; episodes: { number: number; path: string }[] } | null;

/** The show and its episodes, kept for a while (the watch page asks for them on load and per stream). */
const episodeList = (anime: AnimeRef) =>
  cached<Found>(
    `animegg:eps:${anime.id}`,
    { fresh: 900, keep: 86_400, freshFor: (d) => (d?.episodes.length ? 900 : 60), persist: (d) => !!d?.episodes.length },
    async () => {
      const show = await findShow(anime);
      if (!show) return null;
      const html = await get(`/series/${show.slug}`, 600);
      const byNumber = new Map<number, string>();
      for (const [, path, n] of (html ?? "").matchAll(/href="(\/[^"]*-episode-(\d+))"/g)) {
        const number = Number(n);
        if (number > 0 && !byNumber.has(number)) byNumber.set(number, path);
      }
      const episodes = [...byNumber].map(([number, path]) => ({ number, path })).sort((a, b) => a.number - b.number);
      return { show, episodes };
    },
  );

export const animeggProvider: SourceProvider = {
  id: "animegg",
  name: "AnimeGG",
  audio: ["sub"],
  tags: ["h-sub"],

  isEnabled() {
    return true;
  },

  async getEpisodes(anime: AnimeRef): Promise<EpisodeInfo[]> {
    const found = await episodeList(anime);
    return (found?.episodes ?? []).map(({ number }) => ({ number }));
  },

  async getStream(anime: AnimeRef, episode: number): Promise<Stream | null> {
    const found = await episodeList(anime);
    const ep = found?.episodes.find((e) => e.number === episode);
    if (!ep) return null;
    const page = await get(ep.path);
    const embed = page?.match(/id="subbed-[^"]*"[^>]*>\s*<iframe src="(\/embed\/\d+)"/)?.[1];
    if (!embed) return null;
    const player = await get(embed);
    const files = [...(player ?? "").matchAll(/file:\s*"(\/play\/\d+\/video\.mp4\?for=\d+)",\s*label:\s*"([^"]*)"/g)].map((m) => ({
      path: m[1],
      label: m[2] || "auto",
    }));
    if (!files.length) return null;
    // Sharpest first.
    files.sort((a, b) => (parseInt(b.label) || 0) - (parseInt(a.label) || 0));
    const sources: StreamSource[] = await Promise.all(
      files.map(async (f) => ({ url: await hlsLink(`${BASE}${f.path}`, REFERER), type: "mp4" as const, quality: f.label, hardSub: true })),
    );
    return { sources, subtitles: [] };
  },
};
