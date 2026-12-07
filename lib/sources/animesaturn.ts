// Streams from AnimeSaturn (https://animesaturn.ro), ported from Pal's Seanime extension.
// Italian anime: the "sub" track is Japanese audio with Italian subtitles burned in, the
// "dub" one is Italian audio. The site finds shows by name; its player (aniunity) exposes
// a source.json with plain MP4 files. Its file host answers any site but wants the player's
// Referer for some files, so those go through this site's HLS route.

import type { AnimeRef, Audio, EpisodeInfo, SourceProvider, Stream, SubtitleTrack } from "./types";
import { decodeHtml, getJson, getText, proxied, proxiedSubs, titleScore, titlesOf } from "./util";

const BASE = "https://animesaturn.ro";
const REFERER = `${BASE}/`;
const PLAYER_REFERER = "https://play.aniunity.me/";

type Hit = { path: string; title: string; dub: boolean };

function parseSearch(html: string): Hit[] {
  const hits: Hit[] = [];
  for (const block of html.matchAll(/<article class="bs"[\s\S]*?<\/article>/g)) {
    const b = block[0];
    const path = b.match(/href="([^"]+)"/)?.[1];
    const title = b.match(/title="([^"]+)"/)?.[1] ?? b.match(/<h2[^>]*>([^<]+)<\/h2>/)?.[1];
    if (!path || !title) continue;
    const badge = b.match(/class="[^"]*\bsb\b[^"]*"[^>]*>\s*([^<]*)/i)?.[1] ?? "";
    const name = decodeHtml(title);
    const dub =
      /^\s*dub\s*$/i.test(badge.trim()) ||
      /\b(dub|doppiaggio)\b/i.test(name) ||
      (/\(ita\)\s*$/i.test(name) && !/\bsub\b/i.test(name));
    hits.push({ path, title: name, dub });
  }
  return hits;
}

/** The show best matching this AniList entry, preferring the wanted audio. */
async function findShow(anime: AnimeRef, dub: boolean): Promise<Hit | null> {
  const titles = titlesOf(anime);
  const seen = new Set<string>();
  let best: Hit | null = null;
  let bestScore = 0;
  let fallback: Hit | null = null;
  let fallbackScore = 0;
  for (const title of titles.slice(0, 3)) {
    const html = await getText(`${BASE}/?s=${encodeURIComponent(title)}`, { Referer: REFERER }, 3600);
    if (!html) continue;
    for (const hit of parseSearch(html)) {
      if (seen.has(hit.path)) continue;
      seen.add(hit.path);
      const score = titleScore(hit.title, titles);
      if (score > fallbackScore) {
        fallback = hit;
        fallbackScore = score;
      }
      if (hit.dub !== dub) continue;
      if (score > bestScore) {
        best = hit;
        bestScore = score;
      }
    }
    if (bestScore >= 0.9) break;
  }
  if (bestScore >= 0.5) return best;
  return fallbackScore >= 0.5 ? fallback : null;
}

type EpisodeLink = { href: string; number: number };

function parseEpisodes(html: string): EpisodeLink[] {
  const seen = new Set<number>();
  const out: EpisodeLink[] = [];
  for (const li of html.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/g)) {
    const block = li[1];
    if (!/epl-num/.test(block) || /\/feed\//.test(block)) continue;
    const href = block.match(/href="([^"]+)"/)?.[1];
    const number = Number.parseInt(block.match(/class="epl-num"[^>]*>\s*([\d.]+)/)?.[1] ?? "", 10);
    if (!href || !Number.isFinite(number) || number <= 0 || seen.has(number)) continue;
    seen.add(number);
    out.push({ href, number });
  }
  return out.sort((a, b) => a.number - b.number);
}

type SourceJson = {
  ok?: boolean;
  audios?: Record<
    string,
    {
      providers?: { type?: string; parts?: { url?: string; duration?: number }[] }[];
      subtitles?: { url?: string; language?: string; label?: string }[];
      skip?: { intro?: number[]; outro?: number[] };
    }
  >;
};

export const animeSaturnProvider: SourceProvider = {
  id: "animesaturn",
  name: "AnimeSaturn (ITA)",
  audio: ["sub", "dub"],
  tags: ["h-sub"],

  isEnabled() {
    return true;
  },

  async getEpisodes(anime: AnimeRef): Promise<EpisodeInfo[]> {
    const hit = await findShow(anime, false);
    if (!hit) return [];
    const html = await getText(hit.path, { Referer: REFERER }, 600);
    if (!html) return [];
    const episodes = parseEpisodes(html);
    // A separate dub listing means the show has an Italian dub as well.
    const dubbed = (await findShow(anime, true))?.dub === true;
    return episodes.map((e) => ({ number: e.number, dub: dubbed }));
  },

  async getStream(anime: AnimeRef, episode: number, audio: Audio = "sub"): Promise<Stream | null> {
    const hit = await findShow(anime, audio === "dub");
    if (!hit) return null;
    const show = await getText(hit.path, { Referer: REFERER }, 600);
    const link = show ? parseEpisodes(show).find((e) => e.number === episode) : null;
    if (!link) return null;

    const page = await getText(link.href, { Referer: REFERER }, 300);
    const iframe = page?.match(/id="pembed"[\s\S]{0,800}?<iframe[^>]+src="([^"]+)"/i)?.[1] ?? page?.match(/<iframe[^>]+src="([^"]+)"/i)?.[1];
    if (!iframe) return null;
    const playerUrl = new URL(iframe.replace(/&amp;/g, "&"), link.href).href;
    const sourceUrl = new URL(playerUrl);
    sourceUrl.pathname = sourceUrl.pathname.replace(/\/[^/]*$/, "/source.json");
    sourceUrl.search = "";

    const data = await getJson<SourceJson>(sourceUrl.href, { Referer: playerUrl });
    const tracks = data?.ok ? data.audios ?? {} : {};
    const track = tracks[audio] ?? tracks.sub ?? Object.values(tracks)[0];
    const parts = (track?.providers ?? []).flatMap((p) => p.parts ?? []).map((p) => p.url).filter((u): u is string => !!u);
    if (!parts.length) return null;

    const sources = await Promise.all(
      parts.map(async (url, i) => ({
        url: await proxied(url, { Referer: PLAYER_REFERER, Origin: "https://play.aniunity.me" }),
        type: "mp4" as const,
        quality: "auto",
        ...(parts.length > 1 ? { label: `Part ${i + 1}` } : {}),
      })),
    );

    const subtitles: SubtitleTrack[] = await Promise.all(
      (track?.subtitles ?? [])
        .filter((s): s is { url: string; language?: string; label?: string } => typeof s.url === "string")
        .map(async (s, i) => ({
          url: await proxiedSubs(s.url, PLAYER_REFERER),
          lang: /ita|italian/i.test(`${s.language ?? ""} ${s.label ?? ""}`) ? "it" : "und",
          label: s.language ?? s.label ?? `Subtitle ${i + 1}`,
          default: i === 0,
        })),
    );

    const range = (r?: number[]) => (Array.isArray(r) && r.length === 2 ? { start: r[0], end: r[1] } : undefined);
    return { sources, subtitles, intro: range(track?.skip?.intro), outro: range(track?.skip?.outro) };
  },
};
