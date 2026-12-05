// "Sun": strm.cx's own catalogue (https://strm.cx), an anime player made to be embedded on other
// sites. (strm.cx is also one of the watch page's players, for any server's stream.) A player URL
// picks the show by AniList id (/stream/anilist/<id>/<episode>/<track>), so there's no title
// matching, and its availability API says which versions an episode has: "ssub" (soft subs),
// "hsub" (hard subs) and "dub". The player runs in an iframe with its own controls and tells the
// page about playback (see components/EmbedPlayer), so progress, auto-next and server switching
// still work. The availability API refuses requests from other sites' browsers, so it's asked
// from here.

import type { AnimeRef, Audio, EpisodeInfo, SourceProvider, Stream, StreamSource } from "./types";

const API = "https://api.strm.cx/v1/availability";
const PLAYER = "https://strm.cx/stream/anilist";
/** The player's accent: Mayoi's pink. */
const ACCENT = "d03a73";

type Track = "ssub" | "hsub" | "dub";

async function tracks(anime: AnimeRef, episode: number): Promise<Track[]> {
  const res = await fetch(`${API}?anilist_id=${anime.id}&episode_number=${episode}`, {
    headers: { Accept: "application/json" },
    next: { revalidate: 900 },
    signal: AbortSignal.timeout(8_000),
  }).catch(() => null);
  if (!res?.ok) return [];
  const data = (await res.json().catch(() => null)) as { available?: boolean; tracks?: string[] } | null;
  return data?.available ? (data.tracks ?? []).filter((t): t is Track => t === "ssub" || t === "hsub" || t === "dub") : [];
}

/**
 * strm.cx has no episode list: if it has the first episode in the wanted version, offer every
 * aired one (an episode it turns out not to have is refused at play time and the next server is
 * tried).
 */
async function episodesWith(anime: AnimeRef, want: (t: Track[]) => boolean, dub: boolean): Promise<EpisodeInfo[]> {
  const count = anime.airedEpisodes || anime.totalEpisodes || 0;
  if (!count) return [];
  const first = await tracks(anime, 1);
  if (!want(first)) return [];
  return Array.from({ length: count }, (_, i) => ({ number: i + 1, dub: dub && first.includes("dub") }));
}

const embed = (anime: AnimeRef, episode: number, t: Track, hardSub = false): StreamSource => ({
  url: `${PLAYER}/${anime.id}/${episode}/${t}?color=${ACCENT}`,
  type: "embed",
  quality: "auto",
  ...(hardSub ? { hardSub: true } : {}),
});

/** Sun: soft subs (and dub). Its hard-subbed version is the separate Sun H-Sub server. */
export const strmcxProvider: SourceProvider = {
  id: "strmcx",
  name: "Sun",
  audio: ["sub", "dub"],
  tags: ["s-sub", "embed"],

  isEnabled() {
    return true;
  },

  getEpisodes(anime: AnimeRef): Promise<EpisodeInfo[]> {
    return episodesWith(anime, (t) => t.includes("ssub") || t.includes("dub"), true);
  },

  async getStream(anime: AnimeRef, episode: number, audio: Audio = "sub"): Promise<Stream | null> {
    const have = await tracks(anime, episode);
    const t: Track = audio === "dub" ? "dub" : "ssub";
    return have.includes(t) ? { sources: [embed(anime, episode, t)], subtitles: [] } : null;
  },
};

/** Sun H-Sub: strm.cx's hard-subbed version ("hsub"), in the hard-sub group. */
export const strmcxHardSubProvider: SourceProvider = {
  id: "strmcx-hsub",
  name: "Sun H-Sub",
  audio: ["sub"],
  tags: ["h-sub", "embed"],

  isEnabled() {
    return true;
  },

  getEpisodes(anime: AnimeRef): Promise<EpisodeInfo[]> {
    return episodesWith(anime, (t) => t.includes("hsub"), false);
  },

  async getStream(anime: AnimeRef, episode: number): Promise<Stream | null> {
    const have = await tracks(anime, episode);
    return have.includes("hsub") ? { sources: [embed(anime, episode, "hsub", true)], subtitles: [] } : null;
  },
};
