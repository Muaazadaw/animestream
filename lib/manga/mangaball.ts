// Chapters and pages from MangaBall (https://mangaball.com), ported from dip-land's Seanime
// extension. A plain JSON API gathering releases from many sites; we keep English ones, one
// per chapter number. A manga is matched to AniList by title (its own or an alternative one);
// adult titles are skipped. Page images load in the browser sent without a Referer (their
// Cloudflare turns servers away, so they can't go through /api/manga/image). Server only.

import type { MediaTitle } from "../anilist";
import type { Chapter } from "./mangadex";
import { norm } from "./text";

const BASE = "https://mangaball.com";
const API = `${BASE}/api/v1`;
const HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
  Accept: "application/json",
};

/** Our chapter ids look like "mb-68c6a4888f520e1ece9fe3ea": MangaBall's chapter id with a prefix. */
export const CHAPTER_ID = /^mb-([0-9a-f]{24})$/;

async function api<T>(url: string, revalidate: number): Promise<T | null> {
  const res = await fetch(url, { headers: HEADERS, next: { revalidate } }).catch(() => null);
  return res?.ok ? ((await res.json().catch(() => null)) as T | null) : null;
}

type Hit = { _id: string; name: string; alternateName?: string[] | string; is18plus?: boolean };
type Release = { id: string; name?: string | null; created_at?: string; group?: { name?: string } | null };
type Group = { chapter_number: number | string; releases?: Release[] };

/** The MangaBall title id for an AniList manga, or null if there's no exact title match. */
async function findTitle(title: MediaTitle): Promise<string | null> {
  const wanted = new Set([title.english, title.romaji, title.native].filter(Boolean).map((t) => norm(t!)));
  for (const q of [title.english, title.romaji].filter(Boolean) as string[]) {
    const params = new URLSearchParams({ keyword: q, sort_by: "lastupdate", sort_order: "desc", adult_mode: "all", tag_mode: "AND", limit: "20" });
    const res = await api<{ data?: Hit[] }>(`${API}/title/search-advanced?${params}`, 86400);
    for (const hit of res?.data ?? []) {
      if (hit.is18plus || !/^[0-9a-f]{24}$/.test(hit._id)) continue;
      const alt = Array.isArray(hit.alternateName) ? hit.alternateName : hit.alternateName ? [hit.alternateName] : [];
      if (wanted.has(norm(hit.name)) || alt.some((a) => wanted.has(norm(a)))) return hit._id;
    }
  }
  return null;
}

/** English chapters MangaBall has for an AniList manga, oldest first. */
export async function getChapters(title: MediaTitle): Promise<Chapter[]> {
  const id = await findTitle(title);
  if (!id) return [];
  const chapters: Chapter[] = [];
  for (let page = 1, last = 1; page <= Math.min(last, 10); page++) {
    const params = new URLSearchParams({ title_id: id, page: String(page), limit: "500", group_by: "chapter_number", sort_order: "asc", lang: "en" });
    const res = await api<{ grouped_data?: Group[]; pagination?: { total_pages?: number } }>(`${API}/title/chapter-listing?${params}`, 600);
    last = res?.pagination?.total_pages ?? 1;
    for (const g of res?.grouped_data ?? []) {
      const number = String(g.chapter_number);
      // The first release; a name from any of them. "(1r0n)…" ones are placeholders, and all-caps
      // ones ("TCB SCANS") are usually the scanlator's name.
      const first = g.releases?.find((r) => /^[0-9a-f]{24}$/.test(r.id));
      if (!first || !Number.isFinite(parseFloat(number))) continue;
      const name =
        g.releases?.map((r) => r.name?.trim() ?? "").find((n) => n && !n.startsWith("(1r0n)") && /\p{Ll}/u.test(n)) ?? null;
      chapters.push({
        id: `mb-${first.id}`,
        number,
        title: name,
        pages: 0,
        group: first.group?.name ?? null,
        publishedAt: first.created_at ? new Date(`${first.created_at.replace(/Z?$/, "")}Z`).toISOString() : null,
      });
    }
  }
  chapters.sort((a, b) => parseFloat(a.number) - parseFloat(b.number));
  // Releases filed under another series sometimes land far past the real last chapter (a "606"
  // after 232): drop numbers more than 50 past the one before them.
  while (chapters.length > 1 && parseFloat(chapters.at(-1)!.number) - parseFloat(chapters.at(-2)!.number) > 50) chapters.pop();
  return chapters;
}

/** True for a MangaBall page image: its hosts change, but the path is always /storage/<title id>/…. */
export function isImageUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && /^\/storage\/[0-9a-f]{24}\/[\w./-]+\.(?:jpe?g|png|webp|gif)$/i.test(u.pathname);
  } catch {
    return false;
  }
}

/** Page image URLs for a MangaBall chapter id. */
export async function getChapterPages(chapterId: string): Promise<{ pages: string[]; number: string } | null> {
  const m = chapterId.match(CHAPTER_ID);
  if (!m) return null;
  const res = await api<{ data?: { chapter?: { number?: number | string; pages?: string[] } } }>(
    `https://api.mangaball.com/api/v1/chapter-detail?chapter_id=${m[1]}`,
    300,
  );
  const pages = (res?.data?.chapter?.pages ?? []).filter(isImageUrl);
  return pages.length ? { pages, number: String(res?.data?.chapter?.number ?? "") } : null;
}
