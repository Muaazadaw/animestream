// Streams from Re:ANIME (https://reanime.to) through Sharky's Reanime restream proxy, ported
// from its Seanime extension. The proxy takes the AniList id directly (no title matching) and
// serves CORS-enabled HLS and subtitles, so nothing goes through the AniFlow proxy. Each
// episode has two soft-sub servers, HD-1 and HD-2, and some episodes also have an H-SUB
// release with the subtitles burned into the video. The soft-sub servers are labelled
// sources (so the watch page offers a Server menu); H-SUB is its own provider, "Reanime H-Sub".

import { background } from "../cache";
import { relayJson } from "../relay";
import type { AnimeRef, Audio, EpisodeInfo, SourceProvider, Stream, StreamSource, SubtitleTrack } from "./types";

const PROXY = "https://reanime.sharky.systems";
const SERVERS = ["HD-1", "HD-2"];

type Resolved = {
  ok?: boolean;
  streamUrl?: string;
  type?: string;
  quality?: string;
  server?: string;
  servers?: string[];
  subtitles?: { url?: string; language?: string; isDefault?: boolean }[];
};

type EpisodesResponse = { ok?: boolean; episodes?: { number?: number; title?: string }[] };

async function api<T>(path: string, revalidate = 0, timeout = 15_000): Promise<T | null> {
  const res = await fetch(`${PROXY}${path}`, {
    headers: { Accept: "application/json" },
    ...(revalidate ? { next: { revalidate } } : { cache: "no-store" as const }),
    signal: AbortSignal.timeout(timeout),
  }).catch((e) => {
    console.warn(`[reanime] ${path} failed: ${String(e).slice(0, 120)}`);
    return null;
  });
  if (res && !res.ok) console.warn(`[reanime] ${path} answered ${res.status}`);
  return res?.ok ? ((await res.json().catch(() => null)) as T | null) : null;
}

/** The server the proxy actually used (it silently falls back to HD-1 when H-SUB is missing). */
const serverOf = (d: Resolved | null) => (d?.server ?? "").toUpperCase();

/**
 * Where an episode's stream is. The proxy usually answers in well under a second, but now and
 * then a request fails or hangs, or H-SUB comes back as HD-1 for an episode that has it; one
 * retry gets past that. Two tries of 7s fit inside the stream route's 15s limit.
 */
async function resolve(anime: AnimeRef, episode: number, audio: Audio, server: string): Promise<Resolved | null> {
  // The relay on Render asks first (warm connection, retry included, answers kept 3 minutes); a miss there is asked from here.
  const relayed = await relayJson<{ resolved: Resolved | null }>("/hsub", { site: "reanime", op: "resolve", id: anime.id, episode, audio, server }, 17_000);
  if (relayed?.resolved?.ok && relayed.resolved.streamUrl && (server !== "H-SUB" || serverOf(relayed.resolved) === "H-SUB")) return relayed.resolved;
  const path = `/api/resolve/ani/${anime.id}/${episode}/${audio}?server=${encodeURIComponent(server)}`;
  const good = (d: Resolved | null) => !!d?.ok && !!d.streamUrl && (server !== "H-SUB" || serverOf(d) === "H-SUB");
  const first = await api<Resolved>(path, 0, 7_000);
  if (good(first)) return first;
  await new Promise((r) => setTimeout(r, 400));
  const second = await api<Resolved>(path, 0, 7_000);
  return good(second) ? second : (second ?? first);
}

/** Episode numbers Re:ANIME has, and whether each one also has a dub. */
async function episodeNumbers(anime: AnimeRef): Promise<EpisodeInfo[]> {
  const relayed = await relayJson<{ episodes: EpisodeInfo[] | null }>("/hsub", { site: "reanime", op: "episodes", id: anime.id }, 20_000);
  if (relayed?.episodes?.length) return relayed.episodes;
  const [sub, dub] = await Promise.all(
    (["sub", "dub"] as const).map((lang) =>
      api<EpisodesResponse>(`/api/episodes?anilistId=${anime.id}&lang=${lang}`, 600),
    ),
  );
  const dubbed = new Set((dub?.ok ? dub.episodes ?? [] : []).map((e) => e.number));
  return (sub?.ok ? sub.episodes ?? [] : [])
    .filter((e): e is { number: number; title?: string } => Number.isInteger(e.number) && e.number! > 0)
    .map((e) => ({ number: e.number, dub: dubbed.has(e.number), ...(e.title ? { title: e.title } : {}) }));
}

export const reanimeProvider: SourceProvider = {
  id: "reanime",
  name: "Reanime",
  audio: ["sub", "dub"],
  tags: ["s-sub"],

  isEnabled() {
    return true;
  },

  getEpisodes(anime: AnimeRef): Promise<EpisodeInfo[]> {
    return episodeNumbers(anime);
  },

  async getStream(anime: AnimeRef, episode: number, audio: Audio = "sub"): Promise<Stream | null> {
    const found = await Promise.all(SERVERS.map((s) => resolve(anime, episode, audio, s)));
    const sources: StreamSource[] = [];
    found.forEach((d, i) => {
      if (d?.ok && typeof d.streamUrl === "string" && /^https:\/\//.test(d.streamUrl)) {
        const label = SERVERS[i];
        sources.push({ url: d.streamUrl, type: d.type === "mp4" ? "mp4" : "hls", quality: label, label });
      }
    });
    if (!sources.length) return null;

    const subs = (found.find((d) => d?.ok)?.subtitles ?? []).filter(
      (s): s is { url: string; language?: string; isDefault?: boolean } => typeof s.url === "string",
    );
    // English full subtitles on by default (not a "forced" or "signs & songs" track).
    const english = subs.findIndex((s) => /english/i.test(s.language ?? "") && !/forced|sign|song/i.test(s.language ?? ""));
    const subtitles: SubtitleTrack[] = subs.map((s, i) => ({
      url: s.url,
      lang: /english/i.test(s.language ?? "") ? "en" : (s.language ?? "und").slice(0, 2).toLowerCase(),
      label: s.language ?? `Subtitle ${i + 1}`,
      default: i === (english >= 0 ? english : 0),
    }));

    return { sources, subtitles };
  },
};

/** H-SUB: subtitles are burned into the video, so it has no separate tracks. */
export const reanimeHardSubProvider: SourceProvider = {
  id: "reanime-hsub",
  name: "Reanime H-Sub",
  audio: ["sub"],
  tags: ["h-sub"],

  isEnabled() {
    return true;
  },

  async getEpisodes(anime: AnimeRef): Promise<EpisodeInfo[]> {
    const viaRelay = await relayJson<{ episodes: EpisodeInfo[] | null }>("/hsub", { site: "reanime", op: "episodes", id: anime.id, hsub: true }, 25_000);
    if (Array.isArray(viaRelay?.episodes)) return viaRelay.episodes.map((e) => ({ ...e, dub: false }));
    const episodes = await episodeNumbers(anime);
    if (!episodes.length) return [];
    // H-SUB comes and goes per episode (it is often missing from episode 1), so probe
    // the middle of the run to decide whether this show has hard-subbed releases at all.
    const probe = await resolve(anime, episodes[Math.floor(episodes.length / 2)].number, "sub", "H-SUB");
    if (serverOf(probe) !== "H-SUB") return [];
    return episodes.map((e) => ({ number: e.number, dub: false, ...(e.title ? { title: e.title } : {}) }));
  },

  async getStream(anime: AnimeRef, episode: number): Promise<Stream | null> {
    const found = await resolve(anime, episode, "sub", "H-SUB");
    // The proxy answers with HD-1 when that episode has no H-SUB, so check what it sent back.
    if (serverOf(found) !== "H-SUB" || !found?.streamUrl || !/^https:\/\//.test(found.streamUrl)) return null;
    // Warm the next episode on the relay while this one plays.
    background(relayJson("/hsub", { site: "reanime", op: "resolve", id: anime.id, episode: episode + 1, audio: "sub", server: "H-SUB" }, 17_000));
    return {
      sources: [
        {
          url: found.streamUrl,
          type: found.type === "mp4" ? "mp4" : "hls",
          quality: found.quality ?? "1080p",
          label: "H-SUB",
          hardSub: true,
        },
      ],
      subtitles: [],
    };
  },
};
