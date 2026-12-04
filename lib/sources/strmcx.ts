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

export const strmcxProvider: SourceProvider = {
  id: "strmcx",
  name: "Sun",
  audio: ["sub", "dub"],
  tags: ["s-sub", "embed"],

  isEnabled() {
    return true;
  },

  // strm.cx has no episode list: if it has the first episode, offer every aired one (an episode
  // it turns out not to have is refused at play time and the next server is tried).
  async getEpisodes(anime: AnimeRef): Promise<EpisodeInfo[]> {
    const count = anime.airedEpisodes || anime.totalEpisodes || 0;
    if (!count) return [];
    const first = await tracks(anime, 1);
    if (!first.length) return [];
    const dub = first.includes("dub");
    return Array.from({ length: count }, (_, i) => ({ number: i + 1, dub }));
  },

  async getStream(anime: AnimeRef, episode: number, audio: Audio = "sub"): Promise<Stream | null> {
    const have = await tracks(anime, episode);
    const url = (t: Track) => `${PLAYER}/${anime.id}/${episode}/${t}?color=${ACCENT}`;
    const sources: StreamSource[] =
      audio === "dub"
        ? have.includes("dub")
          ? [{ url: url("dub"), type: "embed", quality: "auto" }]
          : []
        : (["ssub", "hsub"] as const)
            .filter((t) => have.includes(t))
            .map((t) => ({ url: url(t), type: "embed", quality: "auto", label: t === "ssub" ? "Soft sub" : "Hard sub", hardSub: t === "hsub" }));
    return sources.length ? { sources, subtitles: [] } : null;
  },
};
