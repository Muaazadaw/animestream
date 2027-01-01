// The contract every video source implements. The site never cares where a
// stream comes from: it asks each enabled provider for an episode list and,
// when the viewer presses play, for a playable stream URL.

export type AnimeRef = {
  /** AniList media id. Use it as the key when mapping to your own catalog. */
  id: number;
  title: string;
  /** Every title AniList has for this anime (English, romaji, native, synonyms): searched sources match any. */
  titles?: string[];
  /** Total episodes announced (null if unknown). */
  totalEpisodes: number | null;
  /** Episodes that have aired so far. */
  airedEpisodes: number;
  /** YouTube id of the show's trailer, when AniList has one. */
  trailer?: string;
};

export type EpisodeInfo = {
  number: number;
  title?: string;
  thumbnail?: string;
  /** true for filler episodes, if your source knows. */
  filler?: boolean;
  /** true if a dubbed version of this episode exists on this source. */
  dub?: boolean;
  /** The versions that can be downloaded as a video file (episodes you host yourself only, see /api/download). */
  files?: Audio[];
};

export type Audio = "sub" | "dub";

export type StreamSource = {
  url: string;
  /** "embed": a whole player page shown in an iframe (it reports playback back; see EmbedPlayer). */
  type: "hls" | "mp4" | "embed";
  /** e.g. "1080p". HLS streams usually carry their own quality ladder instead. */
  quality?: string;
  /**
   * Server name when a provider offers several for one episode (e.g. "HD-1", "H-SUB"). With
   * two or more labelled sources the watch page shows a Server menu to pick between them.
   */
  label?: string;
  /** A trailer / preview stood in for the episode (a plain YouTube embed, not a player that reports back). */
  preview?: boolean;
  /** Subtitles burned into the video: the separate subtitle tracks are hidden for it. */
  hardSub?: boolean;
  /** The same HLS stream at its highest quality only, for the strm.cx player (set by /api/stream). */
  best?: string;
};

export type SubtitleTrack = {
  url: string;
  /** BCP-47 language code, e.g. "en". */
  lang: string;
  label: string;
  default?: boolean;
};

export type TimeRange = { start: number; end: number };

/** Timeline pictures: sheets of cols × rows small pictures (w × h), one for every `every` seconds. */
export type PreviewSheets = { urls: string[]; cols: number; rows: number; w: number; h: number; every: number };

export type Stream = {
  sources: StreamSource[];
  /** For streams carrying several audio languages: the one to play ("ja" for sub, "en" for dub). */
  audioLang?: string;
  /** Start with subtitles off (dubs); the tracks stay available in the player. Set by the watch page. */
  captionsOff?: boolean;
  subtitles?: SubtitleTrack[];
  /** Pictures for the timeline's preview box, when the source has them. */
  thumbnails?: PreviewSheets;
  intro?: TimeRange;
  outro?: TimeRange;
};

export interface SourceProvider {
  /** Stable id used in URLs, e.g. "self-hosted". */
  id: string;
  /** Name shown on the server picker. */
  name: string;
  /** Audio tracks this provider can serve. Defaults to ["sub"]. */
  audio?: Audio[];
  /** Short badges on the server picker, e.g. "s-sub" (soft subs), "h-sub" (hard subs), "dl". */
  tags?: string[];
  /** Return false to hide the provider (e.g. when its config is missing). */
  isEnabled(): boolean;
  /** Episodes this provider has for the given anime. Return [] if none. */
  getEpisodes(anime: AnimeRef): Promise<EpisodeInfo[]>;
  /** A playable stream for one episode, or null if unavailable. */
  getStream(anime: AnimeRef, episode: number, audio?: Audio): Promise<Stream | null>;
}
