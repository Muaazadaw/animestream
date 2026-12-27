// Streams from AnimoTVSlash (https://animotvslash.org), ported from Pal's Seanime extension.
// Its stream API takes the AniList id and episode number directly, so there's no title
// matching. An episode can have several servers: HD-1 and HD-2 (soft subtitles) and, for
// some episodes, H-SUB (subtitles burned in). The soft-sub servers make up "AnimoTVSlash"
// (labelled sources, so the watch page offers a Server menu); H-SUB is its own provider,
// "AnimoTVSlash H-Sub". Every stream carries Japanese and English audio, so dub is the same
// stream with English first. Streams and subtitles only load with the API's own Referer /
// Origin, so they go through this site's own HLS and subtitle routes.

import { background } from "../cache";
import { relayJson } from "../relay";
import type { AnimeRef, Audio, EpisodeInfo, PreviewSheets, SourceProvider, Stream, StreamSource, SubtitleTrack } from "./types";
import { proxiedHls, proxiedSubs } from "./util";

const API = "https://animotvslash.ru";
const HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
  Referer: `${API}/`,
  Origin: API,
};

type Range = { start?: number; end?: number } | null;
type AnimoResponse = {
  sources?: { name?: string; url?: string }[];
  subtitles?: { url?: string; label?: string; language?: string; default?: boolean }[];
  intro?: Range;
  outro?: Range;
  thumbnails?: Partial<PreviewSheets> | null;
};

function episodeCount(anime: AnimeRef): number {
  return anime.airedEpisodes > 0 ? anime.airedEpisodes : (anime.totalEpisodes ?? 0);
}

function proxied(path: "m3u8" | "subtitles", url: string): Promise<string> {
  return path === "m3u8" ? proxiedHls(url, HEADERS.Referer) : proxiedSubs(url, HEADERS.Referer);
}

const range = (r: Range) =>
  r && typeof r.start === "number" && typeof r.end === "number" && r.end > r.start ? { start: r.start, end: r.end } : undefined;

/** The episode's timeline pictures, through this site (their host wants its own Referer too). */
async function previewSheets(t: AnimoResponse["thumbnails"]): Promise<PreviewSheets | undefined> {
  const { urls, cols = 0, rows = 0, w = 0, h = 0, every = 0 } = t ?? {};
  if (!Array.isArray(urls) || !urls.length || !urls.every((u) => /^https:\/\//.test(u))) return;
  if (![cols, rows, w, h].every((n) => Number.isInteger(n) && n > 0) || !(every > 0)) return;
  return { urls: await Promise.all(urls.map((u) => proxied("m3u8", u))), cols, rows, w, h, every };
}

/** Whether a master playlist has an English audio track (the dub). */
async function hasEnglishAudio(master: string): Promise<boolean> {
  const res = await fetch(master, { headers: HEADERS, cache: "no-store", signal: AbortSignal.timeout(10_000) }).catch(() => null);
  const body = res?.ok ? await res.text() : "";
  return /#EXT-X-MEDIA:TYPE=AUDIO[^\n]*LANGUAGE="(?:en|eng|en-[a-z]+)"/i.test(body);
}

/**
 * The API's answer for one episode. Asked through the relay on Render first (warm connections, and answers kept for
 * three minutes); only when the relay can't say (not configured, down, or the site turned it away) is it asked from here.
 */
async function animoData(anime: AnimeRef, episode: number, audio: Audio): Promise<AnimoResponse | null> {
  const relayed = await relayJson<{ status: number; data: AnimoResponse | null }>(
    "/hsub",
    { site: "animo", id: anime.id, episode, lang: audio },
    15_000,
  );
  if (relayed && relayed.status !== 0 && relayed.status !== 403 && relayed.status !== 429 && relayed.status < 500) return relayed.data;
  const res = await fetch(
    `${API}/api/stream/sources/koto?anilistId=${encodeURIComponent(anime.id)}&episode=${encodeURIComponent(episode)}&lang=${audio}`,
    { headers: HEADERS, cache: "no-store", signal: AbortSignal.timeout(12_000) },
  ).catch(() => null);
  return res?.ok ? ((await res.json().catch(() => null)) as AnimoResponse | null) : null;
}

/** One episode's servers from the API: the soft-sub ones (HD-1, HD-2) or the hard-sub one (H-SUB). */
async function getAnimoStream(anime: AnimeRef, episode: number, audio: Audio, hardSub: boolean): Promise<Stream | null> {
  const data = await animoData(anime, episode, audio);
  // Warm the next episode on the relay while this one plays.
  if (hardSub && data?.sources?.length && episode < episodeCount(anime)) {
    background(relayJson("/hsub", { site: "animo", id: anime.id, episode: episode + 1, lang: audio }, 15_000));
  }
  const servers = (data?.sources ?? [])
    .filter((s): s is { name?: string; url: string } => typeof s.url === "string" && /^https:\/\//.test(s.url))
    .map((s) => ({ url: s.url, label: s.name?.trim() || "Server" }))
    .filter((s) => /^h-?sub$/i.test(s.label) === hardSub)
    .sort((a, b) => a.label.localeCompare(b.label)); // HD-1 before HD-2
  if (!servers.length) return null;
  if (audio === "dub" && !(await hasEnglishAudio(servers[0].url))) return null;

  const sources: StreamSource[] = await Promise.all(
    servers.map(async (s) => ({
      url: await proxied("m3u8", s.url),
      type: "hls" as const,
      quality: s.label,
      label: s.label,
      hardSub,
    })),
  );

  // Burned-in subtitles: the separate tracks would only double them up.
  const subs = hardSub
    ? []
    : (data?.subtitles ?? []).filter((s): s is { url: string; label?: string; language?: string; default?: boolean } => typeof s.url === "string");
  // English full subtitles on by default (not a "forced" or "signs & songs" track).
  const english = subs.findIndex((s) => /english/i.test(s.label ?? s.language ?? "") && !/forced|sign|song/i.test(s.label ?? ""));
  const subtitles: SubtitleTrack[] = await Promise.all(
    subs.map(async (s, i) => ({
      url: await proxied("subtitles", s.url),
      lang: (s.language ?? "en").slice(0, 2).toLowerCase(),
      label: s.label ?? s.language ?? `Subtitle ${i + 1}`,
      default: i === (english >= 0 ? english : 0),
    })),
  );

  return {
    sources,
    subtitles,
    // One stream, both languages: the player picks this audio track.
    audioLang: audio === "dub" ? "en" : "ja",
    intro: range(data?.intro ?? null),
    outro: range(data?.outro ?? null),
    thumbnails: await previewSheets(data?.thumbnails),
  };
}

// The API has no episode list; offer every aired episode (a missing one just fails over).
function animoEpisodes(anime: AnimeRef, dub: boolean): EpisodeInfo[] {
  return Array.from({ length: episodeCount(anime) }, (_, i) => ({ number: i + 1, dub }));
}

/** HD-1 / HD-2: soft subtitles, with a Server menu to pick between them. */
export const animotvslashProvider: SourceProvider = {
  id: "animotvslash",
  name: "AnimoTVSlash",
  audio: ["sub", "dub"],
  tags: ["s-sub"],

  isEnabled() {
    return Boolean(process.env.AUTH_SECRET);
  },

  async getEpisodes(anime: AnimeRef): Promise<EpisodeInfo[]> {
    return animoEpisodes(anime, true);
  },

  getStream(anime: AnimeRef, episode: number, audio: Audio = "sub"): Promise<Stream | null> {
    return getAnimoStream(anime, episode, audio, false);
  },
};

/** H-SUB: subtitles burned into the video (only some episodes have it). */
export const animotvslashHardSubProvider: SourceProvider = {
  id: "animotvslash-hsub",
  name: "AnimoTVSlash H-Sub",
  audio: ["sub"],
  tags: ["h-sub"],

  isEnabled() {
    return Boolean(process.env.AUTH_SECRET);
  },

  async getEpisodes(anime: AnimeRef): Promise<EpisodeInfo[]> {
    return animoEpisodes(anime, false);
  },

  getStream(anime: AnimeRef, episode: number): Promise<Stream | null> {
    return getAnimoStream(anime, episode, "sub", true);
  },
};
