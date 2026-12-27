// Chapters and pages from Atsumaru (https://atsu.moe), ported from Pal's Seanime extension.
// A plain JSON API; page images load directly. A manga is matched to AniList by title and
// alternative names, and by start year when several match (e.g. "Solo Leveling" is both
// the 2018 manhwa and an older entry). Server only.

import type { MediaTitle } from "../anilist";
import { cached } from "../cache";
import type { LatestItem } from "./latest";
import type { Chapter } from "./mangadex";
import { relayConfigured, relayed } from "../relay";
import { norm } from "./text";

const BASE = "https://atsu.moe";
const CDN = "https://cdn.atsu.moe";
const HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
  Accept: "application/json",
  Referer: `${BASE}/`,
  // Without fetch metadata the API answers with a chapter's pages in a scrambled order (the pages are all there,
  // the readers' own site shows them in order). Sec-Fetch-Site is the header that decides it.
  "Sec-Fetch-Site": "same-origin",
  "Sec-Fetch-Mode": "cors",
  "Sec-Fetch-Dest": "empty",
};

/**
 * Our chapter ids look like "at-oZOG5.C7KP4c": Atsumaru's manga id and chapter id. Both can
 * contain "-" and "_" (e.g. manga "Y-bf"), so a dot separates them.
 */
export const CHAPTER_ID = /^at-([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/;

// Atsumaru refuses Cloudflare's servers (403). Direct is tried first (it works from a home
// connection); after one refusal this Worker isolate asks through the relay on Render instead
// (lib/relay). Atsumaru refuses that too, so its lists come through a proxy that is paid by the
// megabyte: ask only for the fields that are used, and keep every answer (see `kept`).
let directBlocked = false;
// If the relay is refused too (or its paid allowance for the day is used up), leave Atsumaru alone for a while.
let relayBlockedUntil = 0;

/** Atsumaru's answer, or null when it doesn't have what was asked for. Throws when it couldn't be asked: that is not a "no". */
async function get<T>(path: string, referer?: string): Promise<T | null> {
  const headers = referer ? { ...HEADERS, Referer: referer } : HEADERS;
  const json = async (res: Response | null) => {
    if (res?.status === 404) return null;
    if (!res?.ok || !res.headers.get("content-type")?.includes("json")) throw new Error(`Atsumaru: ${res?.status ?? "no answer"}`);
    return (await res.json()) as T;
  };
  if (!directBlocked || !relayConfigured()) {
    const res = await fetch(`${BASE}${path}`, { headers, next: { revalidate: 600 }, signal: AbortSignal.timeout(12_000) }).catch(() => null);
    if (res?.status !== 403 || !relayConfigured()) return json(res);
    directBlocked = true;
  }
  if (Date.now() < relayBlockedUntil) throw new Error("Atsumaru: refused a moment ago");
  const res = await relayed(`${BASE}${path}`, referer ?? `${BASE}/`, 15_000);
  if (res.status === 403) relayBlockedUntil = Date.now() + 10 * 60_000;
  return json(res);
}

const DAY = 86400;
/**
 * `load()`'s answer, kept for `fresh` seconds (an empty one for a day at most) and as a stand-in for a month after.
 * When Atsumaru can't be asked nothing is kept, and the last answer is used, or else `none`.
 */
export function kept<T>(key: string, fresh: number, load: () => Promise<T>, none: T): Promise<T> {
  const empty = (v: T) => v === null || (Array.isArray(v) && !v.length);
  return cached(`manga:at:${key}`, { fresh, keep: 30 * DAY, freshFor: (v) => (empty(v) ? Math.min(fresh, DAY) : fresh) }, load).catch(() => none);
}

/** The catalogue's search, with only the fields named. */
const search = async <T>(query: string, fields: string): Promise<T[]> =>
  ((await get<{ hits?: { document?: T }[] }>(`/collections/manga/documents/search?${query}&highlight_fields=none&include_fields=${fields}`))?.hits ?? []).flatMap((h) => h.document ?? []);
const BY_NAME = "query_by=title%2CenglishTitle%2CotherNames";

type AtDoc = {
  id: string;
  title: string;
  englishTitle?: string | null;
  otherNames?: string[] | null;
  type?: string;
  /** "Comic" or "Novel". */
  medium?: string;
  chapterCount?: number | null;
  releaseYear?: number | null;
  year?: number | null;
};
type AtChapter = {
  id: string;
  number: number | string;
  title?: string | null;
  createdAt?: number | null;
  /** Each scanlation group (or the official release) uploads its own copy of every chapter. */
  scanlationMangaId?: string | null;
  official?: boolean;
};

/** Novel chapter ids look like "an-XwkD.jxCsmX": the same two Atsumaru ids, for a text chapter. */
export const NOVEL_CHAPTER_ID = /^an-([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/;

/**
 * The Atsumaru id for an AniList manga or novel, or null if there's no confident match. Comics
 * and novels share one catalogue (told apart by `medium`); several novel entries can share a
 * title (volumes, re-uploads), so for novels the one with the most chapters wins.
 */
function findManga(title: MediaTitle, year: number | null, novel = false): Promise<string | null> {
  const names = [title.english, title.romaji, title.native].map((t) => norm(t ?? ""));
  return kept(`id:${novel ? "an" : "at"}:${year}:${names.join("|").slice(0, 300)}`, 30 * DAY, () => lookUp(title, year, novel), null);
}

/** The Atsumaru id of a manga listed only under another of its names ("Arch Villain" for Rise of the Supreme Villain). */
function findByOtherName(name: string, year: number | null): Promise<string | null> {
  return kept(`id:at-other:${year}:${norm(name).slice(0, 200)}`, 30 * DAY, () => lookUp({ english: name, romaji: null, native: null, userPreferred: name }, year, false, true), null);
}

/** `sameYearOnly`: for vaguer names, a result that started in another year is another manga. */
async function lookUp(title: MediaTitle, year: number | null, novel: boolean, sameYearOnly = false): Promise<string | null> {
  const wanted = new Set([title.english, title.romaji, title.native].filter(Boolean).map((t) => norm(t!)));
  for (const t of new Set([title.english, title.romaji].filter(Boolean) as string[])) {
    const found = await search<AtDoc>(`q=${encodeURIComponent(t)}&${BY_NAME}&per_page=20`, "id,title,englishTitle,otherNames,type,medium,chapterCount,releaseYear,year");
    // "Other" entries are fan works (doujinshi).
    const hits = found
      .filter((d) => !!d.id && d.type !== "Other" && (d.medium === "Novel") === novel)
      .filter((d) => !sameYearOnly || !year || Math.abs((d.releaseYear ?? d.year ?? year) - year) <= 1)
      .filter((d) => [d.title, d.englishTitle, ...(d.otherNames ?? [])].some((n) => n && wanted.has(norm(n))));
    const sameYear = hits.filter((d) => year && (d.releaseYear ?? d.year) === year);
    const pool = sameYear.length ? sameYear : hits;
    const pick = novel
      ? [...pool].sort((a, b) => (b.chapterCount ?? 0) - (a.chapterCount ?? 0))[0]
      : sameYear[0] ?? (hits.length === 1 ? hits[0] : null);
    if (pick) return pick.id;
  }
  return null;
}

/** Chapters Atsumaru has for an AniList manga, oldest first, one per chapter number. `others` are tried one by one when its main names find nothing. */
export async function getChapters(title: MediaTitle, year: number | null, others: string[] = []): Promise<Chapter[]> {
  let id = await findManga(title, year);
  for (const name of others) id ??= await findByOtherName(name, year);
  return id ? chapterList(id, "at") : [];
}

/** Chapters of an AniList novel (text), oldest first. */
export async function getNovelChapters(title: MediaTitle, year: number | null): Promise<Chapter[]> {
  const id = await findManga(title, year, true);
  return id ? chapterList(id, "an") : [];
}

/** The text of a novel chapter: its title and paragraphs. */
export async function getNovelChapter(chapterId: string): Promise<{ title: string | null; number: string; paragraphs: string[] } | null> {
  const m = chapterId.match(NOVEL_CHAPTER_ID);
  if (!m) return null;
  const data = await get<{ readNovelChapter?: { title?: string | null; number?: number | string; paragraphs?: unknown[] } }>(
    `/api/read/novelChapter?mangaId=${m[1]}&chapterId=${m[2]}`,
    `${BASE}/novel/${m[1]}`,
  ).catch(() => null);
  const ch = data?.readNovelChapter;
  const paragraphs = (ch?.paragraphs ?? []).filter((p): p is string => typeof p === "string" && !!p.trim());
  return paragraphs.length ? { title: ch?.title?.trim() || null, number: String(ch?.number ?? ""), paragraphs } : null;
}

/** A title's chapters by its Atsumaru id, oldest first: comic ("at") or novel text ("an") chapter ids. */
export function chapterList(id: string, prefix: "at" | "an"): Promise<Chapter[]> {
  return kept(`chapters:${prefix}:${id}`, 6 * 3600, () => loadChapters(id, prefix), []);
}

async function loadChapters(id: string, prefix: "at" | "an"): Promise<Chapter[]> {
  const data = await get<{ chapters?: AtChapter[] }>(`/api/manga/allChapters?mangaId=${encodeURIComponent(id)}`);
  // A title usually has several uploads of every chapter (the official one plus fan groups) in no fixed order.
  // Taking whichever comes first mixed groups from one chapter to the next, with different pages and formats, so
  // one group is chosen for the whole title: the official release, else the group with the most chapters.
  // Chapters it lacks come from the next best group.
  const chapters = (data?.chapters ?? []).filter((c) => Number.isFinite(parseFloat(String(c.number))) && /^[A-Za-z0-9_-]+$/.test(c.id));
  const groups = new Map<string, { numbers: Set<number>; official: boolean }>();
  for (const c of chapters) {
    const key = c.scanlationMangaId ?? "";
    const g = groups.get(key) ?? { numbers: new Set<number>(), official: false };
    g.numbers.add(parseFloat(String(c.number)));
    g.official ||= !!c.official;
    groups.set(key, g);
  }
  const rank = new Map([...groups].sort(([ka, a], [kb, b]) => +b.official - +a.official || b.numbers.size - a.numbers.size || (ka < kb ? -1 : 1)).map(([k], i) => [k, i]));
  const order = (c: AtChapter) => rank.get(c.scanlationMangaId ?? "") ?? 0;
  const byNumber = new Map<string, Chapter>();
  for (const c of [...chapters].sort((a, b) => order(a) - order(b))) {
    const number = String(parseFloat(String(c.number)));
    if (byNumber.has(number)) continue; // the best group's upload of each chapter wins
    byNumber.set(number, {
      id: `${prefix}-${id}.${c.id}`,
      number,
      title: c.title && !/^chapter\s+[\d.]+$/i.test(c.title.trim()) ? c.title.trim() : null,
      pages: 0,
      group: null,
      publishedAt: c.createdAt ? new Date(c.createdAt).toISOString() : null,
    });
  }
  return [...byNumber.values()].sort((a, b) => parseFloat(a.number) - parseFloat(b.number));
}

export const REFERER = `${BASE}/`;

/** True for a page image on Atsumaru's CDN or a poster on its site (served through /api/manga/image). */
export function isImageUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && (u.hostname === "cdn.atsu.moe" || (u.hostname === "atsu.moe" && u.pathname.startsWith("/static/")));
  } catch {
    return false;
  }
}

/** Page image URLs for an Atsumaru chapter id. */
export async function getChapterPages(chapterId: string): Promise<{ pages: string[]; number: string } | null> {
  const m = chapterId.match(CHAPTER_ID);
  if (!m) return null;
  const data = await get<{ readChapter?: { number?: number | string; pages?: { image?: string }[] } }>(
    `/api/read/chapter?mangaId=${m[1]}&chapterId=${m[2]}`,
    `${BASE}/read/${m[1]}/${m[2]}`,
  ).catch(() => null);
  const pages = (data?.readChapter?.pages ?? [])
    .map((p) => (p.image ? (p.image.startsWith("http") ? p.image : `${CDN}${p.image}`) : ""))
    .filter(Boolean);
  return pages.length ? { pages, number: String(parseFloat(String(data?.readChapter?.number ?? "0"))) } : null;
}

/** A title as Atsumaru describes it, for titles that aren't on AniList (see lib/manga/external). */
export type AtTitle = {
  id: string;
  title: string;
  englishTitle?: string | null;
  otherNames?: string[] | null;
  /** "Manga", "Manwha", "Manhua", "Novel", "Other" (fan works)… */
  type?: string;
  medium?: string;
  status?: string | null;
  synopsis?: string | null;
  isAdult?: boolean;
  /** Search hits: "/static/posters/x.jpg"; details: { image: "posters/x.jpg" }. */
  poster?: string | { image?: string } | null;
  releaseYear?: number | null;
  year?: number | null;
  released?: number | null;
  genres?: ({ name?: string } | string)[] | null;
  tags?: ({ name?: string } | string)[] | null;
  anilistId?: number | string | null;
  mangaBakaId?: number | string | null;
  mangaUpdatesId?: string | null;
  malId?: number | string | null;
  chapterCount?: number | null;
};

const TITLE_FIELDS = [
  "id", "title", "englishTitle", "otherNames", "type", "medium", "status", "synopsis", "isAdult", "poster", "releaseYear", "year", "released",
  "genres", "tags", "anilistId", "mangaBakaId", "mangaUpdatesId", "malId", "chapterCount",
] as const satisfies (keyof AtTitle)[];

/**
 * The poster's URL. Atsumaru's image server refuses many browsers loading it from another site
 * (and refuses Cloudflare), so posters go through our image route, which fetches them with
 * Atsumaru's Referer (through the relay when Cloudflare is turned away).
 */
export async function posterUrl(t: AtTitle): Promise<string | null> {
  const p = typeof t.poster === "string" ? t.poster : t.poster?.image;
  if (!p) return null;
  const url = /^https:\/\//.test(p) ? p : `${BASE}/${p.startsWith("/static/") ? p.slice(1) : `static/${p.replace(/^\//, "")}`}`;
  return `/api/manga/image?u=${encodeURIComponent(url)}`;
}

/** Catalogue search (comics and novels; "Other" entries are fan works). */
export function searchTitles(q: string): Promise<AtTitle[]> {
  return kept(
    `search:${norm(q).slice(0, 120)}`,
    3 * DAY,
    async () =>
      (await search<AtTitle>(`q=${encodeURIComponent(q)}&${BY_NAME}&per_page=12`, "id,title,englishTitle,otherNames,type,medium,isAdult,poster,releaseYear,year")).filter(
        (d) => !!d.id && /^[A-Za-z0-9_-]+$/.test(d.id) && d.type !== "Other",
      ),
    [],
  );
}

/** One title's details, with its AniList id when Atsumaru knows it. */
export async function getTitle(id: string): Promise<AtTitle | null> {
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(id)) return null;
  return kept(
    `title:${id}`,
    14 * DAY,
    async () => {
      const t = (await get<{ mangaPage?: AtTitle }>(`/api/manga/page?id=${encodeURIComponent(id)}`))?.mangaPage;
      // The page also carries every chapter and a shelf of similar titles: only what AtTitle names is kept.
      return t ? (Object.fromEntries(TITLE_FIELDS.map((f) => [f, t[f]])) as AtTitle) : null;
    },
    null,
  );
}

/**
 * Comics Atsumaru added most recently (with at least one chapter), as Latest Updates items: a new
 * title rather than a new chapter, so the number is empty. Adult titles and fan works are left out. The feed is
 * rebuilt every 15 minutes, day and night, but this list is only asked for every 6 hours.
 */
export const recentlyAdded = () => kept("recent", 6 * 3600, loadRecent, []);

async function loadRecent(): Promise<LatestItem[]> {
  const found = await search<AtTitle & { dateAdded?: number }>(
    `q=*&query_by=title&sort_by=dateAdded%3Adesc&filter_by=${encodeURIComponent("isAdult:false && medium:Comic && chapterCount:>0")}&per_page=30`,
    "id,title,englishTitle,otherNames,type,poster,dateAdded",
  );
  const items: LatestItem[] = [];
  for (const d of found) {
    if (!d.id || !/^[A-Za-z0-9_-]+$/.test(d.id) || d.type === "Other" || !d.dateAdded) continue;
    const type = /manhwa|manwha/i.test(d.type ?? "") ? "Manhwa" : /manhua/i.test(d.type ?? "") ? "Manhua" : "Manga";
    items.push({
      names: [d.englishTitle || d.title, d.title, ...(d.otherNames ?? [])].filter((n): n is string => !!n),
      chapterId: `at-new-${d.id}`,
      number: "",
      at: new Date(d.dateAdded).toISOString(),
      cover: await posterUrl(d),
      key: `at-${d.id}`,
      type,
    });
  }
  return items;
}

/**
 * Light novels Atsumaru added most recently, as Latest Updates cards that open the novel's own page here ("an-…").
 * The catalogue has one entry per volume, so only the newest entry of each series is kept. Adult titles and fan works are left out.
 */
export const recentNovels = () => kept("novels", 6 * 3600, loadNovels, []);

async function loadNovels(): Promise<{ key: string; title: string; cover: string | null; at: string; chapters: number }[]> {
  const found = await search<AtTitle & { dateAdded?: number; chapterCount?: number }>(
    `q=*&query_by=title&sort_by=dateAdded%3Adesc&filter_by=${encodeURIComponent("isAdult:false && medium:Novel && chapterCount:>0 && type:!=Other")}&per_page=60`,
    "id,title,englishTitle,poster,dateAdded,chapterCount",
  );
  const seen = new Set<string>();
  const out: { key: string; title: string; cover: string | null; at: string; chapters: number }[] = [];
  for (const d of found) {
    if (!d.id || !/^[A-Za-z0-9_-]+$/.test(d.id) || !d.dateAdded) continue;
    const title = (d.englishTitle || d.title).replace(/\s*\((?:volume|vol\.?\s*\d+)\)\s*$/i, "").trim();
    const series = title.split(":")[0].trim().toLowerCase();
    if (seen.has(series)) continue;
    seen.add(series);
    out.push({ key: `an-${d.id}`, title, cover: await posterUrl(d), at: new Date(d.dateAdded).toISOString(), chapters: d.chapterCount ?? 0 });
    if (out.length >= 24) break;
  }
  return out;
}
