// Streams from Re:ANIME (https://reanime.to) through Sharky's Reanime restream proxy, ported
// from its Seanime extension. The proxy takes the AniList id directly (no title matching) and
// serves CORS-enabled HLS and subtitles, so nothing goes through the AniFlow proxy. Each
// episode has two servers, HD-1 and HD-2, both with soft subtitles; they're labelled sources,
// so the watch page offers a Server menu.

import type { AnimeRef, Audio, EpisodeInfo, SourceProvider, Stream, StreamSource, SubtitleTrack } from "./types";

const PROXY = "https://reanime.sharky.systems";
const SERVERS = ["HD-1", "HD-2"];

type Resolved = {
  ok?: boolean;
  streamUrl?: string;
  type?: string;
  subtitles?: { url?: string; language?: string; isDefault?: boolean }[];
};

async function api<T>(path: string, revalidate = 0): Promise<T | null> {
  const res = await fetch(`${PROXY}${path}`, {
    headers: { Accept: "application/json" },
    ...(revalidate ? { next: { revalidate } } : { cache: "no-store" as const }),
  }).catch(() => null);
  return res?.ok ? ((await res.json().catch(() => null)) as T | null) : null;
}

const resolve = (anime: AnimeRef, episode: number, audio: Audio, server: string) =>
  api<Resolved>(`/api/resolve/ani/${anime.id}/${episode}/${audio}?server=${encodeURIComponent(server)}`);

export const reanimeProvider: SourceProvider = {
  id: "reanime",
  name: "Reanime",
  audio: ["sub", "dub"],
  tags: ["s-sub"],

  isEnabled() {
    return true;
  },

  async getEpisodes(anime: AnimeRef): Promise<EpisodeInfo[]> {
    const [sub, dub] = await Promise.all(
      (["sub", "dub"] as const).map((lang) =>
        api<{ ok?: boolean; episodes?: { number?: number; title?: string }[] }>(
          `/api/episodes?anilistId=${anime.id}&lang=${lang}`,
          600,
        ),
      ),
    );
    const dubbed = new Set((dub?.ok ? dub.episodes ?? [] : []).map((e) => e.number));
    return (sub?.ok ? sub.episodes ?? [] : [])
      .filter((e): e is { number: number; title?: string } => Number.isInteger(e.number) && e.number! > 0)
      .map((e) => ({ number: e.number, dub: dubbed.has(e.number) }));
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
