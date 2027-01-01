// What downloads (lib/downloads.ts) may use, how an episode's file is cut up and named, and when a download
// is deleted again. Nothing here touches the network or the browser, so tests/downloads.test.ts can check it.

import type { MangaSourceId, SourceChapters } from "./manga/sources";

/**
 * The manga servers a chapter may be saved from, best first. Never Atsumaru or MangaFire: their pages, and even
 * their page lists, can go through the paid proxy, where four chapters would use up a whole day.
 */
export const SAVE_MANGA_FROM: MangaSourceId[] = ["mangapill", "mangakatana", "mangabuddy1", "weebcentral", "asura"];

/** The same chapter on the servers it may be saved from: the one asked for first, when that's one of them. */
export function copiesOf(chapter: { id: string; number: string }, sources: SourceChapters): string[] {
  const n = parseFloat(chapter.number);
  const ids = SAVE_MANGA_FROM.flatMap((s) => {
    const list = sources[s] ?? [];
    const copy = list.find((c) => c.id === chapter.id) ?? list.find((c) => parseFloat(c.number) === n);
    return copy ? [copy.id] : [];
  });
  return ids.includes(chapter.id) ? [chapter.id, ...ids.filter((id) => id !== chapter.id)] : ids;
}

/** Where a title's picture can be read from for saving. Null for the servers that are only reached through the paid proxy. */
export function pictureToSave(url: string): string | null {
  if (/atsu\.moe|mangafire|mfcdn/i.test(decodeURIComponent(url))) return null;
  return url.startsWith("/") ? url : `/api/manga/image?u=${encodeURIComponent(url)}`;
}

/** Where a waiting chapter is tried, the copy it was coming from first. */
export const placesToTry = (rec: { from: string[]; src?: string }): string[] => [...new Set(rec.src ? [rec.src, ...rec.from] : rec.from)];

/** `range`: this part of a bigger file, which is `of` bytes long. */
export type SaveFile = { name: string; url: string; range?: { from: number; to: number; of: number } };

const PIECE_BYTES = 2 * 1024 ** 2;
/** An episode's file in pieces, so it can be paused, carried on, and fetched several at a time. */
export const piecesOf = (url: string, size: number): SaveFile[] =>
  Array.from({ length: Math.ceil(size / PIECE_BYTES) }, (_, i) => ({
    name: `f${i}`,
    url,
    range: { from: i * PIECE_BYTES, to: Math.min(size, (i + 1) * PIECE_BYTES) - 1, of: size },
  }));

/** "Show - E01.mp4", without the characters Windows refuses in a file name. */
export const episodeFile = (title: string, episode: string, audio?: "sub" | "dub") =>
  `${title.replace(/[\\/:*?"<>|\x00-\x1f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120)} - E${episode.padStart(2, "0")}${audio === "dub" ? " (Dub)" : ""}.mp4`;

const DAY_MS = 86400_000;
/** Finished a day ago or more, after it was saved: "Delete when finished" takes it. */
export const isStale = (r: { state: string; finishedAt?: number }, now: number) => r.state === "done" && !!r.finishedAt && now - r.finishedAt >= DAY_MS;

const HOUR_MS = 3600_000;
/**
 * Whether Mayoi's copy of an episode can go, now that the device was given the file. After a tap it surely was. Sent by
 * itself it may still be waiting: browsers ask before they let a site download several files. `full`: room is needed.
 */
export function canDrop(r: { given?: number; tapped?: boolean }, now: number, full = false): boolean {
  const keep = r.tapped ? (full ? HOUR_MS / 60 : HOUR_MS) : full ? HOUR_MS : DAY_MS;
  return !!r.given && now - r.given >= keep;
}

const GB = 1024 ** 3;
/** Whether the storage limit (in GB, 0 for none) still has room. */
export const hasRoom = (used: number, limitGb: number) => !limitGb || used < limitGb * GB;

/** "41 s", "1 min 12 s", "1 h 3 min". */
export function timeText(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const min = s < 3600 ? Math.floor(s / 60) : Math.round(s / 60);
  const [big, small] = s < 3600 ? [`${min} min`, s % 60 ? `${s % 60} s` : ""] : [`${Math.floor(min / 60)} h`, min % 60 ? `${min % 60} min` : ""];
  return small ? `${big} ${small}` : big;
}

/** "11.8 MB/s", "640 KB/s". */
export const speedText = (perSecond: number) => (perSecond >= 1024 ** 2 ? `${(perSecond / 1024 ** 2).toFixed(1)} MB/s` : `${Math.round(perSecond / 1024)} KB/s`);

/** "6.4 MB", "330 MB", "2.9 GB" (1024 to the next one up). */
export function sizeText(bytes: number): string {
  if (bytes >= GB) return `${(bytes / GB).toFixed(1).replace(/\.0$/, "")} GB`;
  const mb = bytes / 1024 ** 2;
  return `${mb < 10 ? mb.toFixed(1).replace(/\.0$/, "") : Math.round(mb)} MB`;
}
