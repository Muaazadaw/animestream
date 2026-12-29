// What downloads (lib/downloads.ts) may use, how a saved episode's playlists are written, and when a download
// is deleted again. Nothing here touches the network or the browser, so tests/downloads.test.ts can check it.

import type { MangaSourceId, SourceChapters } from "./manga/sources";

/**
 * The manga servers a chapter may be saved from, best first. Never Atsumaru or MangaFire: their pages, and even
 * their page lists, can go through the paid proxy, where four chapters would use up a whole day.
 */
export const SAVE_MANGA_FROM: MangaSourceId[] = ["mangapill", "mangakatana", "mangabuddy1", "weebcentral", "asura"];

/**
 * The video servers an episode may be saved from: subtitles in the picture, then subtitles in their own file.
 * The others can't be: Sun is another site's whole player, AnimeHeaven one big file, and AniPM and KickAssAnime
 * need the relay.
 */
export const SAVE_VIDEO_FROM = { hard: ["reanime-hsub", "animotvslash-hsub"], soft: ["reanime", "animotvslash"] };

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

type VideoServer = { id: string; audio: string[]; numbers: number[]; dubs?: number[] };

/** The kind of subtitles asked for comes first; a dub has only the one kind. */
function kinds(audio: "sub" | "dub", soft: boolean): string[] {
  const { hard, soft: own } = SAVE_VIDEO_FROM;
  return audio === "dub" ? own : soft ? [...own, ...hard] : [...hard, ...own];
}

/** The servers known to have an episode, in the order to try them. */
export function videoOrder(servers: VideoServer[], ep: number, audio: "sub" | "dub", soft: boolean): string[] {
  return kinds(audio, soft).filter((id) => {
    const s = servers.find((x) => x.id === id);
    return !!s && s.audio.includes(audio) && s.numbers.includes(ep) && (audio === "sub" || (s.dubs ?? []).includes(ep));
  });
}

/**
 * Where a waiting download is tried, the server it was coming from first. For an episode with subtitles that is every
 * server it may come from, listed or not: a server's list can be late when you tap Download, and asking one that
 * hasn't got it costs nothing. A dub keeps to the servers that said they have it, so it can't turn into the original.
 */
export function placesToTry(rec: { kind: string; from: string[]; src?: string; audio?: "sub" | "dub"; soft?: boolean }): string[] {
  const list = rec.kind === "episode" && rec.audio !== "dub" ? kinds("sub", !!rec.soft) : rec.from;
  return [...new Set(rec.src ? [rec.src, ...list] : list)];
}

const attr = (line: string, name: string) => line.match(new RegExp(`[:,]${name}=(?:"([^"]*)"|([^,]*))`, "i"))?.slice(1).find((v) => v !== undefined) ?? "";
const LANGS: Record<string, RegExp> = { ja: /^(ja|jp|jpn|japanese)\b/i, en: /^(en|eng|english)\b/i };

/** From a master playlist: the best picture up to 1080p and its sound in `lang`. Null when the playlist is the video itself. */
export function pickStreams(master: string, base: string, lang?: string): { video: string; audio: string | null; info: string } | null {
  const lines = master.split("\n").map((l) => l.trim());
  const variants = lines.flatMap((line, i) => {
    if (!line.startsWith("#EXT-X-STREAM-INF:")) return [];
    const url = lines.slice(i + 1).find((l) => l && !l.startsWith("#"));
    return url ? [{ line, url, height: Number(attr(line, "RESOLUTION").split("x")[1]) || 0, rate: Number(attr(line, "BANDWIDTH")) || 0 }] : [];
  });
  if (!variants.length) return null;
  const over = (h: number) => Number(h > 1080);
  const best = variants.sort((a, b) => over(a.height) - over(b.height) || b.height - a.height || b.rate - a.rate)[0];
  const group = attr(best.line, "AUDIO");
  const tracks = group ? lines.filter((l) => l.startsWith("#EXT-X-MEDIA:") && attr(l, "TYPE") === "AUDIO" && attr(l, "GROUP-ID") === group) : [];
  const want = lang ? LANGS[lang] : undefined;
  const track =
    (want && tracks.find((t) => want.test(attr(t, "LANGUAGE")) || want.test(attr(t, "NAME")))) || tracks.find((t) => attr(t, "DEFAULT") === "YES") || tracks[0];
  const uri = track ? attr(track, "URI") : "";
  const info = [`BANDWIDTH=${best.rate || 2_000_000}`];
  if (best.height) info.push(`RESOLUTION=${attr(best.line, "RESOLUTION")}`);
  if (attr(best.line, "CODECS")) info.push(`CODECS="${attr(best.line, "CODECS")}"`);
  // A track without an address of its own is already in the video.
  return { video: new URL(best.url, base).href, audio: uri ? new URL(uri, base).href : null, info: info.join(",") };
}

export type SaveFile = { name: string; url: string; /** Fine to do without. */ optional?: boolean };

/** A video or sound playlist with every address replaced by a saved file's name, and the files to save. */
export function localPlaylist(text: string, base: string, prefix: string): { text: string; files: SaveFile[]; seconds: number } {
  if (!/^#EXT-X-ENDLIST/m.test(text)) throw new Error("not a whole episode");
  // shortcut: pieces cut out of one big file aren't supported, until a server used here needs it
  if (/BYTERANGE/.test(text)) throw new Error("pieces of one file");
  if (/METHOD=(?!NONE|AES-128)|KEYFORMAT="(?!identity)/.test(text)) throw new Error("locked video");
  const files: SaveFile[] = [];
  const names = new Map<string, string>();
  const keep = (address: string) => {
    const url = new URL(address, base).href;
    let name = names.get(url);
    if (!name) {
      name = `${prefix}${files.length}`;
      names.set(url, name);
      files.push({ name, url });
    }
    return name;
  };
  let seconds = 0;
  const out = text.split("\n").map((raw) => {
    const line = raw.trim();
    if (line.startsWith("#EXTINF:")) seconds += parseFloat(line.slice(8)) || 0;
    if (!line || (line.startsWith("#") && !/^#EXT-X-(KEY|MAP):/.test(line))) return line;
    return line.startsWith("#") ? line.replace(/URI="([^"]+)"/, (_, u: string) => `URI="${keep(u)}"`) : keep(line);
  });
  if (!files.length) throw new Error("empty playlist");
  return { text: out.join("\n"), files, seconds };
}

/** The saved episode's own master playlist: the one picture, and its sound when that is a separate file. */
export function localMaster(info: string, separateSound: boolean): string {
  const sound = separateSound ? `#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="Sound",DEFAULT=YES,AUTOSELECT=YES,URI="audio.m3u8"\n` : "";
  return `#EXTM3U\n${sound}#EXT-X-STREAM-INF:${info}${separateSound ? ',AUDIO="a"' : ""}\nvideo.m3u8\n`;
}

const DAY_MS = 86400_000;
/** Finished a day ago or more, after it was saved: "Delete when finished" takes it. */
export const isStale = (r: { state: string; finishedAt?: number }, now: number) => r.state === "done" && !!r.finishedAt && now - r.finishedAt >= DAY_MS;

const GB = 1024 ** 3;
/** Whether the storage limit (in GB, 0 for none) still has room. */
export const hasRoom = (used: number, limitGb: number) => !limitGb || used < limitGb * GB;

/** "6.4 MB", "330 MB", "2.9 GB" (1024 to the next one up). */
export function sizeText(bytes: number): string {
  if (bytes >= GB) return `${(bytes / GB).toFixed(1).replace(/\.0$/, "")} GB`;
  const mb = bytes / 1024 ** 2;
  return `${mb < 10 ? mb.toFixed(1).replace(/\.0$/, "") : Math.round(mb)} MB`;
}
