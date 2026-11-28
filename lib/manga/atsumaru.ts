// Chapters and pages from Atsumaru (https://atsu.moe), ported from Pal's Seanime extension.
// A plain JSON API; page images load directly. A manga is matched to AniList by title and
// alternative names, and by start year when several match (e.g. "Solo Leveling" is both
// the 2018 manhwa and an older entry). Server only.

import type { MediaTitle } from "../anilist";
import type { Chapter } from "./mangadex";
import { norm } from "./text";

const BASE = "https://atsu.moe";
const CDN = "https://cdn.atsu.moe";
const HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
  Accept: "application/json",
  Referer: `${BASE}/`,
};

/** Our chapter ids look like "at-oZOG5-C7KP4c": Atsumaru's manga id and chapter id. */
export const CHAPTER_ID = /^at-([A-Za-z0-9]+)-([A-Za-z0-9_-]+)$/;

async function get<T>(path: string, revalidate: number, referer?: string): Promise<T | null> {
  const res = await fetch(`${BASE}${path}`, {
    headers: referer ? { ...HEADERS, Referer: referer } : HEADERS,
    next: { revalidate },
  }).catch(() => null);
  if (!res?.ok || !res.headers.get("content-type")?.includes("json")) return null;
  return (await res.json().catch(() => null)) as T | null;
}

type AtDoc = { id: string; title: string; englishTitle?: string | null; otherNames?: string[] | null; type?: string; releaseYear?: number | null; year?: number | null };
type AtChapter = { id: string; number: number | string; title?: string | null; createdAt?: number | null };

/** The Atsumaru manga id for an AniList manga, or null if there's no confident match. */
async function findManga(title: MediaTitle, year: number | null): Promise<string | null> {
  const wanted = new Set([title.english, title.romaji, title.native].filter(Boolean).map((t) => norm(t!)));
  for (const t of [title.english, title.romaji].filter(Boolean) as string[]) {
    const data = await get<{ hits?: { document?: AtDoc }[] }>(
      `/collections/manga/documents/search?q=${encodeURIComponent(t)}&query_by=title%2CenglishTitle%2CotherNames`,
      86400,
    );
    // "Other" entries are fan works (doujinshi).
    const hits = (data?.hits ?? [])
      .map((h) => h.document)
      .filter((d): d is AtDoc => !!d?.id && d.type !== "Other")
      .filter((d) => [d.title, d.englishTitle, ...(d.otherNames ?? [])].some((n) => n && wanted.has(norm(n))));
    const pick = hits.find((d) => year && (d.releaseYear ?? d.year) === year) ?? (hits.length === 1 ? hits[0] : null);
    if (pick) return pick.id;
  }
  return null;
}

/** Chapters Atsumaru has for an AniList manga, oldest first, one per chapter number. */
export async function getChapters(title: MediaTitle, year: number | null): Promise<Chapter[]> {
  const id = await findManga(title, year);
  if (!id) return [];
  const data = await get<{ chapters?: AtChapter[] }>(`/api/manga/allChapters?mangaId=${encodeURIComponent(id)}`, 600);
  const byNumber = new Map<string, Chapter>();
  for (const c of data?.chapters ?? []) {
    const n = parseFloat(String(c.number));
    if (!Number.isFinite(n) || !/^[A-Za-z0-9_-]+$/.test(c.id)) continue;
    const number = String(n);
    if (byNumber.has(number)) continue; // first upload of each chapter wins
    byNumber.set(number, {
      id: `at-${id}-${c.id}`,
      number,
      title: c.title && !/^chapter\s+[\d.]+$/i.test(c.title.trim()) ? c.title.trim() : null,
      pages: 0,
      group: null,
      publishedAt: c.createdAt ? new Date(c.createdAt).toISOString() : null,
    });
  }
  return [...byNumber.values()].sort((a, b) => parseFloat(a.number) - parseFloat(b.number));
}

/** Page image URLs for an Atsumaru chapter id. */
export async function getChapterPages(chapterId: string): Promise<{ pages: string[]; number: string } | null> {
  const m = chapterId.match(CHAPTER_ID);
  if (!m) return null;
  const data = await get<{ readChapter?: { number?: number | string; pages?: { image?: string }[] } }>(
    `/api/read/chapter?mangaId=${m[1]}&chapterId=${m[2]}`,
    300,
    `${BASE}/read/${m[1]}/${m[2]}`,
  );
  const pages = (data?.readChapter?.pages ?? [])
    .map((p) => (p.image ? (p.image.startsWith("http") ? p.image : `${CDN}${p.image}`) : ""))
    .filter(Boolean);
  return pages.length ? { pages, number: String(parseFloat(String(data?.readChapter?.number ?? "0"))) } : null;
}
