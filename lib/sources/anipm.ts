// Episodes and streams from AniPM's "Beta" server (https://ani.pm, streams on beta.cno.to), ported
// from Thekingcrusher's Seanime extension. Shows are looked up by AniList id, so a match is exact.
// One stream carries every audio language (we play Japanese for sub, English for dub) and lists
// its subtitles as HLS playlists, each holding a single .vtt file; we offer the English ones.
// The stream refuses requests from other sites (any Origin or Referer but its own), so it goes
// through the AniFlow API's proxy; the subtitle files load directly. (The extension's other
// servers go through an embed player whose Cloudflare turns servers away, so they're left out.)

import type { AnimeRef, Audio, EpisodeInfo, SourceProvider, Stream, SubtitleTrack } from "./types";

const BASE = "https://ani.pm";
const PROXY_URL = (process.env.ANIFLOW_BASE_URL ?? "").replace(/\/$/, "");
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
const HEADERS = { "User-Agent": UA, Accept: "application/json", Referer: `${BASE}/` };

/** Language codes: per-episode lists use 3 letters ("jpn"), the playlists 2 ("ja"). */
const AUDIO_CODE: Record<Audio, string> = { sub: "jpn", dub: "eng" };

type Beta = {
  available?: boolean;
  origin?: string;
  path?: string;
  episodes?: number[];
  // sets: [audio languages, subtitle languages]; runs: [first ep, last ep, set index].
  episodeLangs?: { sets?: [string[], string[]][]; runs?: [number, number, number][] };
};

async function beta(anilistId: number): Promise<Beta | null> {
  const res = await fetch(`${BASE}/api/anime/beta-server/${anilistId}`, { headers: HEADERS, next: { revalidate: 600 }, signal: AbortSignal.timeout(10_000) }).catch(() => null);
  const b = res?.ok ? ((await res.json().catch(() => null)) as Beta | null) : null;
  return b?.available && b.origin && /^https:\/\/[\w.-]+$/.test(b.origin) && b.path ? b : null;
}

/** Audio languages of one episode ("jpn", "eng", …); empty when the show doesn't say. */
function audioOf(b: Beta, ep: number): string[] {
  const run = b.episodeLangs?.runs?.find(([from, to]) => ep >= from && ep <= to);
  return (run && b.episodeLangs?.sets?.[run[2]]?.[0]) || [];
}

/** The episode's master playlist: /watch/<title>-<show id> → /hls/<show id>-<title>/E0001/master.m3u8. */
function masterUrl(b: Beta, ep: number): string | null {
  const m = b.path!.match(/^\/watch\/([\w-]+)-(\d+)$/);
  return m ? `${b.origin}/hls/${m[2]}-${m[1]}/E${String(ep).padStart(4, "0")}/master.m3u8` : null;
}

const attrs = (line: string) =>
  Object.fromEntries([...line.matchAll(/([A-Z0-9-]+)=("[^"]*"|[^,]*)/g)].map((m) => [m[1], m[2].replace(/^"|"$/g, "")]));

/** English subtitles from the master playlist: one full track, then one of signs & songs. */
async function englishSubtitles(master: string, playlist: string): Promise<SubtitleTrack[]> {
  const english = playlist
    .split("\n")
    .filter((l) => l.startsWith("#EXT-X-MEDIA:") && l.includes("TYPE=SUBTITLES"))
    .map(attrs)
    .filter((a) => a.URI && /^en\b/i.test(a.LANGUAGE ?? ""));
  // Some episodes list a full track from more than one release; the first of each kind will do.
  const entries = [english.find((a) => a.FORCED !== "YES"), english.find((a) => a.FORCED === "YES")].filter((a) => !!a);
  const tracks: SubtitleTrack[] = [];
  for (const a of entries) {
    // Each one is a one-segment playlist whose segment is the .vtt file.
    const index = new URL(a.URI, master).href;
    const res = await fetch(index, { headers: { "User-Agent": UA }, next: { revalidate: 3600 }, signal: AbortSignal.timeout(10_000) }).catch(() => null);
    const vtt = res?.ok ? (await res.text()).split("\n").find((l) => l.trim() && !l.startsWith("#"))?.trim() : undefined;
    if (!vtt) continue;
    tracks.push({
      url: new URL(vtt, index).href,
      lang: "en",
      label: a.FORCED === "YES" ? "English (signs & songs)" : "English",
      default: tracks.length === 0,
    });
  }
  return tracks;
}

export const anipmProvider: SourceProvider = {
  id: "anipm",
  name: "AniPM",
  audio: ["sub", "dub"],
  tags: ["s-sub"],

  // Streams need the AniFlow API's proxy for their headers.
  isEnabled() {
    return Boolean(PROXY_URL);
  },

  async getEpisodes(anime: AnimeRef): Promise<EpisodeInfo[]> {
    const b = await beta(anime.id);
    if (!b) return [];
    return [...new Set(b.episodes ?? [])]
      .filter((n) => Number.isInteger(n) && n > 0)
      .sort((x, y) => x - y)
      .map((number) => ({ number, dub: audioOf(b, number).includes(AUDIO_CODE.dub) }));
  },

  async getStream(anime: AnimeRef, episode: number, audio: Audio = "sub"): Promise<Stream | null> {
    const b = await beta(anime.id);
    if (!b?.episodes?.includes(episode)) return null;
    const langs = audioOf(b, episode);
    if (langs.length && !langs.includes(AUDIO_CODE[audio])) return null;
    const master = masterUrl(b, episode);
    if (!master) return null;
    const res = await fetch(master, { headers: { "User-Agent": UA }, next: { revalidate: 3600 }, signal: AbortSignal.timeout(10_000) }).catch(() => null);
    const playlist = res?.ok ? await res.text() : "";
    if (!playlist.startsWith("#EXTM3U")) return null;
    // The headers its own player page would send.
    const params = new URLSearchParams({
      url: master,
      referer: `${b.origin}${b.path}/${episode}?lang=${audio}&embed=ani`,
      origin: b.origin!,
      audio: audio === "dub" ? "english" : "japanese",
    });
    return {
      sources: [{ url: `${PROXY_URL}/api/proxy/m3u8?${params}`, type: "hls", quality: "auto" }],
      // Every audio language is in the one stream; play Japanese (sub) or English (dub).
      audioLang: audio === "dub" ? "en" : "ja",
      subtitles: await englishSubtitles(master, playlist),
    };
  },
};
