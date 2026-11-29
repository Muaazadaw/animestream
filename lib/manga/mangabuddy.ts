// Chapters and pages from MangaBuddy (https://mangak.io), ported from Pal's Seanime extension.
// A JSON API for search and chapter lists; a chapter's page list is in its page's __NEXT_DATA__.
// A manga is matched to AniList by title (its own or an alternative one). Page images refuse
// requests without a mangak.io Referer, so they go through /api/manga/image. Server only.

import type { MediaTitle } from "../anilist";
import type { Chapter } from "./mangadex";
import { norm } from "./text";

const BASE = "https://mangak.io";
const API = "https://api.mangak.io";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";
const HEADERS = { "User-Agent": UA, Accept: "application/json", "X-Requested-With": "XMLHttpRequest", Referer: `${BASE}/` };
export const REFERER = `${BASE}/`;

/** Our chapter ids look like "bd-solo-leveling.chapter-12-5": the title and chapter slugs from the chapter's URL. */
export const CHAPTER_ID = /^bd-([a-z0-9-]{1,160})\.([a-z0-9-]{1,60})$/i;

async function api<T>(url: string, revalidate: number): Promise<T | null> {
  const res = await fetch(url, { headers: HEADERS, next: { revalidate } }).catch(() => null);
  const body = res?.ok ? ((await res.json().catch(() => null)) as { success?: boolean; data?: T } | null) : null;
  return body?.success ? (body.data ?? null) : null;
}

type Hit = { id: string; cv?: number | string; name: string; alt_names?: { name?: string }[] | null; alt_name?: string | null };
type BdChapter = { url?: string; name?: string | null; updated_at?: string | null };

/** The MangaBuddy title ("id" and "cv", which the chapter list wants) for an AniList manga, or null without an exact title match. */
async function findTitle(title: MediaTitle): Promise<Hit | null> {
  const wanted = new Set([title.english, title.romaji, title.native].filter(Boolean).map((t) => norm(t!)));
  for (const q of [title.english, title.romaji].filter(Boolean) as string[]) {
    const res = await api<{ items?: Hit[] }>(`${API}/titles/search?page=1&limit=10&q=${encodeURIComponent(q)}`, 86400);
    for (const hit of res?.items ?? []) {
      if (!/^\w{1,24}$/.test(hit.id)) continue;
      const names = [hit.name, hit.alt_name, ...(hit.alt_names ?? []).map((a) => a.name)].filter((n): n is string => !!n);
      if (names.some((n) => wanted.has(norm(n)))) return hit;
    }
  }
  return null;
}

/** "Chapter 118.5" / "Vol.1 Chapter 5" → "118.5" / "5"; else the URL's "chapter-118-5" → "118.5". */
function chapterNumber(c: BdChapter): string | null {
  const m = (c.name ?? "").match(/chapter[-\s]*(\d+(?:[-.]\d+)?)/i) ?? (c.url ?? "").match(/chapter-(\d+(?:-\d+)?)(?:$|\/)/i);
  return m ? m[1].replace("-", ".") : null;
}

/** English chapters MangaBuddy has for an AniList manga, oldest first (one per chapter number). */
export async function getChapters(title: MediaTitle): Promise<Chapter[]> {
  const hit = await findTitle(title);
  if (!hit) return [];
  const res = await api<{ chapters?: BdChapter[] }>(
    `${API}/titles/${hit.id}/chapters${hit.cv ? `?cv=${encodeURIComponent(String(hit.cv))}` : ""}`,
    600,
  );
  const byNumber = new Map<string, Chapter>();
  for (const c of res?.chapters ?? []) {
    const path = c.url?.match(/^\/([a-z0-9-]{1,160})\/([a-z0-9-]{1,60})$/i);
    const number = chapterNumber(c);
    if (!path || !number || byNumber.has(number)) continue;
    // A name beyond "Chapter 12" ("Chapter 12: The Gate" → "The Gate").
    const name = c.name?.replace(/^.*?chapter[-\s]*\d+(?:[-.]\d+)?\s*[:-]?\s*/i, "").trim() || null;
    byNumber.set(number, {
      id: `bd-${path[1]}.${path[2]}`,
      number,
      title: name,
      pages: 0,
      group: null,
      publishedAt: c.updated_at ?? null,
    });
  }
  // Many series also carry re-uploads numbered "12.1", "12.2" … (or "1.1" … "1.9" with no chapter 1),
  // which would show up as extra chapters. Real in-between chapters are "12.5": keep only those,
  // and only next to their whole chapter.
  return [...byNumber.values()]
    .filter((c) => !c.number.includes(".") || (/\.5$/.test(c.number) && byNumber.has(c.number.split(".")[0])))
    .sort((a, b) => parseFloat(a.number) - parseFloat(b.number));
}

/** True for a page image on MangaBuddy's image servers ("rx.qvzrc.org/r/p/…", the host changes). */
export function isImageUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return (
      u.protocol === "https:" && /^rx\.[a-z0-9-]+\.[a-z]{2,6}$/.test(u.hostname) && /^\/r\/p\/[0-9a-f]+\/[0-9a-f]+\/[0-9a-f]+\.(?:webp|jpe?g|png|gif)$/i.test(u.pathname)
    );
  } catch {
    return false;
  }
}

/** Page image URLs for a MangaBuddy chapter id. */
export async function getChapterPages(chapterId: string): Promise<{ pages: string[]; number: string } | null> {
  const m = chapterId.match(CHAPTER_ID);
  if (!m) return null;
  const res = await fetch(`${BASE}/${m[1]}/${m[2]}`, { headers: { "User-Agent": UA, Accept: "text/html", Referer: `${BASE}/` }, next: { revalidate: 300 } }).catch(
    () => null,
  );
  const html = res?.ok ? await res.text() : "";
  const json = html.match(/<script id="__NEXT_DATA__" type="application\/json">([^<]+)<\/script>/)?.[1];
  let chapter: { images?: unknown; name?: string } | undefined;
  try {
    chapter = json ? JSON.parse(json)?.props?.pageProps?.initialChapter : undefined;
  } catch {
    chapter = undefined;
  }
  const pages = (Array.isArray(chapter?.images) ? chapter.images : []).filter((u): u is string => typeof u === "string" && isImageUrl(u));
  const number = chapterNumber({ name: chapter?.name, url: `/${m[1]}/${m[2]}` }) ?? "";
  return pages.length ? { pages, number } : null;
}
