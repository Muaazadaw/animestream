// Chapters and pages from MangaDex's public API (https://api.mangadex.org/docs).
// Manga info comes from AniList; MangaDex is matched to it through the AniList
// id it stores ("links.al"). Only chapters MangaDex hosts are listed; ones that
// just point to another site are left out. Server only.

import type { MediaTitle } from "../anilist";
import { cleanName, nameKey, type ChapterNames } from "./names";

const API = "https://api.mangadex.org";
// MangaDex asks API clients to identify themselves.
const HEADERS = { "User-Agent": "Mayoi/1.0 (+https://mayoi.co)", Accept: "application/json" };
const RATINGS = ["safe", "suggestive", "erotica"];

export type Chapter = {
  id: string;
  /** "12", "12.5"… */
  number: string;
  title: string | null;
  pages: number;
  /** Scanlation group, credited in the reader. */
  group: string | null;
  publishedAt: string | null;
};

async function get<T>(path: string, params: [string, string][], revalidate: number): Promise<T | null> {
  const qs = new URLSearchParams(params);
  const res = await fetch(`${API}${path}?${qs}`, { headers: HEADERS, next: { revalidate }, signal: AbortSignal.timeout(12_000) }).catch(() => null);
  return res?.ok ? ((await res.json()) as T) : null;
}

/** MangaDex's user ratings for many titles at once (one request), 0–100: the Bayesian average, else the plain one. */
export async function getRatings(ids: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const list = [...new Set(ids)].slice(0, 100);
  if (!list.length) return out;
  const data = await get<{ statistics?: Record<string, { rating?: { average?: number | null; bayesian?: number | null } }> }>(
    "/statistics/manga",
    list.map((id): [string, string] => ["manga[]", id]),
    3600,
  );
  for (const [id, st] of Object.entries(data?.statistics ?? {})) {
    const r = st.rating?.bayesian || st.rating?.average;
    if (r && r > 0) out.set(id, Math.round(r * 10));
  }
  return out;
}

type MdManga = { id: string; attributes: { links?: Record<string, string> | null } };

/** The MangaDex id for an AniList manga, or null if MangaDex doesn't have it. Throws when it didn't answer, which isn't the same. */
export async function findMangaDexId(anilistId: number, title: MediaTitle): Promise<string | null> {
  const titles = [...new Set([title.romaji, title.english, title.native].filter(Boolean) as string[])];
  let answered = true;
  for (const t of titles) {
    const data = await get<{ data: MdManga[] }>(
      "/manga",
      [
        ["title", t],
        ["limit", "20"],
        ["order[relevance]", "desc"],
        ...RATINGS.map((r): [string, string] => ["contentRating[]", r]),
      ],
      86400,
    );
    if (!data) answered = false;
    const hit = data?.data.find((m) => String(m.attributes.links?.al ?? "") === String(anilistId));
    if (hit) return hit.id;
  }
  if (!answered) throw new Error("MangaDex didn't answer");
  return null;
}

type MdChapter = {
  id: string;
  attributes: { chapter: string | null; title: string | null; pages: number; externalUrl: string | null; publishAt: string | null };
  relationships: { type: string; attributes?: { name?: string } }[];
};

/** English chapters MangaDex hosts, oldest first, one per chapter number. */
export async function getChapters(mangaDexId: string): Promise<Chapter[]> {
  const all: MdChapter[] = [];
  for (let offset = 0; offset < 5000; offset += 500) {
    const data = await get<{ data: MdChapter[]; total: number }>(
      `/manga/${mangaDexId}/feed`,
      [
        ["translatedLanguage[]", "en"],
        ["includes[]", "scanlation_group"],
        ["order[chapter]", "asc"],
        ["limit", "500"],
        ["offset", String(offset)],
        ...RATINGS.map((r): [string, string] => ["contentRating[]", r]),
      ],
      600,
    );
    if (!data) break;
    all.push(...data.data);
    if (offset + 500 >= data.total) break;
  }

  const byNumber = new Map<string, Chapter>();
  for (const c of all) {
    const a = c.attributes;
    if (a.externalUrl || a.pages < 1) continue;
    const number = a.chapter ?? "0";
    if (byNumber.has(number)) continue; // first upload of each chapter wins
    byNumber.set(number, {
      id: c.id,
      number,
      title: a.title || null,
      pages: a.pages,
      group: c.relationships.find((r) => r.type === "scanlation_group")?.attributes?.name ?? null,
      publishedAt: a.publishAt,
    });
  }
  return [...byNumber.values()].sort((x, y) => parseFloat(x.number) - parseFloat(y.number));
}

/**
 * English chapter names MangaDex knows, by chapter number ("12", "12.5"), including
 * chapters it only links to elsewhere. Used to name chapters from other sources. Throws when it didn't answer.
 */
export async function getChapterTitles(mangaDexId: string): Promise<ChapterNames> {
  const titles: ChapterNames = {};
  for (let offset = 0; offset < 5000; offset += 500) {
    const data = await get<{ data: MdChapter[]; total: number }>(
      `/manga/${mangaDexId}/feed`,
      [
        ["translatedLanguage[]", "en"],
        ["includes[]", "scanlation_group"],
        ["order[chapter]", "asc"],
        ["limit", "500"],
        ["offset", String(offset)],
        ...RATINGS.map((r): [string, string] => ["contentRating[]", r]),
      ],
      600,
    );
    if (!data) throw new Error("MangaDex didn't answer");
    for (const c of data.data) {
      const n = c.attributes.chapter;
      const t = cleanName(c.attributes.title);
      if (n && t) titles[nameKey(n)] ??= t;
    }
    if (offset + 500 >= data.total) break;
  }
  return titles;
}

/** Page image URLs for a chapter (full quality and data-saver). They stay valid for ~15 minutes. */
export async function getChapterPages(
  chapterId: string,
): Promise<{ pages: string[]; saver: string[]; number: string | null; group: string | null } | null> {
  const [res, info] = await Promise.all([
    fetch(`${API}/at-home/server/${chapterId}`, { headers: HEADERS, cache: "no-store", signal: AbortSignal.timeout(12_000) }).catch(() => null),
    get<{ data: MdChapter }>(`/chapter/${chapterId}`, [["includes[]", "scanlation_group"]], 3600),
  ]);
  if (!res?.ok) return null;
  const d = (await res.json()) as { baseUrl: string; chapter: { hash: string; data: string[]; dataSaver: string[] } };
  return {
    number: info?.data.attributes.chapter ?? null,
    group: info?.data.relationships.find((r) => r.type === "scanlation_group")?.attributes?.name ?? null,
    pages: d.chapter.data.map((f) => `${d.baseUrl}/data/${d.chapter.hash}/${f}`),
    saver: d.chapter.dataSaver.map((f) => `${d.baseUrl}/data-saver/${d.chapter.hash}/${f}`),
  };
}

export type LatestChapter = {
  /** AniList id of the manga (MangaDex's link), so it opens on this site. */
  anilistId: number;
  number: string;
  chapterId: string;
  /** ISO time the chapter came out. */
  at: string;
};

type MdFeedChapter = {
  id: string;
  attributes: { chapter: string | null; pages: number; externalUrl: string | null; readableAt: string };
  relationships: { type: string; attributes?: { links?: Record<string, string> | null } }[];
};

/** Newest English chapters on MangaDex, one per manga, for manga that are on AniList. */
export async function getLatestChapters(limit = 42): Promise<LatestChapter[]> {
  const data = await get<{ data: MdFeedChapter[] }>(
    "/chapter",
    [
      ["translatedLanguage[]", "en"],
      ["order[readableAt]", "desc"],
      ["includes[]", "manga"],
      ["limit", "100"],
      ...RATINGS.slice(0, 2).map((r): [string, string] => ["contentRating[]", r]),
    ],
    300,
  );
  const seen = new Set<number>();
  const out: LatestChapter[] = [];
  for (const c of data?.data ?? []) {
    if (c.attributes.externalUrl || c.attributes.pages < 1) continue;
    const al = Number(c.relationships.find((r) => r.type === "manga")?.attributes?.links?.al);
    if (!Number.isInteger(al) || al < 1 || seen.has(al)) continue;
    seen.add(al);
    out.push({ anilistId: al, number: c.attributes.chapter ?? "?", chapterId: c.id, at: c.attributes.readableAt });
    if (out.length >= limit) break;
  }
  return out;
}

/** A MangaDex title, for titles that aren't on AniList (see lib/manga/external). */
export type MdTitle = {
  id: string;
  title: string;
  altTitles: string[];
  description: string | null;
  status: string | null;
  year: number | null;
  /** "ja", "ko", "zh"… (a Korean original is a manhwa). */
  originalLanguage: string | null;
  tags: string[];
  cover: string | null;
  /** The AniList id it links to, if any. */
  anilistId: number | null;
  mangaUpdatesId: string | null;
  malId: string | null;
};

type MdRaw = {
  id: string;
  attributes: {
    title: Record<string, string>;
    altTitles?: Record<string, string>[];
    description?: Record<string, string>;
    status?: string | null;
    year?: number | null;
    originalLanguage?: string | null;
    links?: Record<string, string> | null;
    tags?: { attributes?: { name?: Record<string, string> } }[];
  };
  relationships: { type: string; attributes?: { fileName?: string } }[];
};

function toTitle(m: MdRaw): MdTitle {
  const a = m.attributes;
  const alt = (a.altTitles ?? []).flatMap((t) => Object.values(t));
  const file = m.relationships.find((r) => r.type === "cover_art")?.attributes?.fileName;
  return {
    id: m.id,
    title: a.title.en ?? Object.values(a.title)[0] ?? alt[0] ?? "Untitled",
    altTitles: alt,
    description: a.description?.en ?? null,
    status: a.status ?? null,
    year: a.year ?? null,
    originalLanguage: a.originalLanguage ?? null,
    tags: (a.tags ?? []).map((t) => t.attributes?.name?.en ?? "").filter(Boolean),
    cover: file ? `https://uploads.mangadex.org/covers/${m.id}/${file}.512.jpg` : null,
    anilistId: Number(a.links?.al) || null,
    // MangaUpdates ids: base 36 now ("sck9kao"); old numeric ones don't map to series pages.
    mangaUpdatesId: /^[a-z0-9]*[a-z][a-z0-9]*$/i.test(a.links?.mu ?? "") ? a.links!.mu : null,
    malId: a.links?.mal ?? null,
  };
}

/** Title search (same ratings as the chapter lists). */
export async function searchTitles(q: string): Promise<MdTitle[]> {
  const data = await get<{ data: MdRaw[] }>(
    "/manga",
    [
      ["title", q],
      ["limit", "12"],
      ["order[relevance]", "desc"],
      ["includes[]", "cover_art"],
      ["hasAvailableChapters", "true"],
      ["availableTranslatedLanguage[]", "en"],
      ...RATINGS.map((r): [string, string] => ["contentRating[]", r]),
    ],
    3600,
  );
  return (data?.data ?? []).map(toTitle);
}

/** One title's details. */
export async function getTitle(id: string): Promise<MdTitle | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const data = await get<{ data: MdRaw }>(`/manga/${id}`, [["includes[]", "cover_art"]], 86400);
  return data?.data ? toTitle(data.data) : null;
}
