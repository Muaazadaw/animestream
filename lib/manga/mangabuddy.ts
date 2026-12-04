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
  const res = await fetch(url, { headers: HEADERS, next: { revalidate }, signal: AbortSignal.timeout(12_000) }).catch(() => null);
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
  return hit ? titleChapters(hit.id, hit.cv) : [];
}

/** A MangaBuddy title's chapters, oldest first (one per chapter number). `cv` is from its search hit or details. */
export async function titleChapters(id: string, cv?: number | string | null): Promise<Chapter[]> {
  if (!/^\w{1,24}$/.test(id)) return [];
  const res = await api<{ chapters?: BdChapter[] }>(`${API}/titles/${id}/chapters${cv ? `?cv=${encodeURIComponent(String(cv))}` : ""}`, 600);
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

/** A title as MangaBuddy describes it, for titles that aren't on AniList (see lib/manga/external). */
export type BdTitle = {
  id: string;
  cv?: number | string | null;
  name: string;
  alt_names?: { name?: string }[] | null;
  cover?: string | null;
  summary?: string | null;
  status?: string | null;
  genres?: { name?: string }[] | null;
  release_date?: string | null;
  is_adult?: boolean;
  /** Links to AniList, MangaDex…: "https://anilist.co/manga/100826". */
  trackers?: { slug?: string; url?: string }[] | null;
};

/** Search results (without trackers; see getTitle). */
export async function searchTitles(q: string): Promise<BdTitle[]> {
  const res = await api<{ items?: BdTitle[] }>(`${API}/titles/search?page=1&limit=12&q=${encodeURIComponent(q)}`, 3600);
  return (res?.items ?? []).filter((t) => /^\w{1,24}$/.test(t.id));
}

/** One title's details, with its links to AniList and other trackers. */
export async function getTitle(id: string): Promise<BdTitle | null> {
  if (!/^\w{1,24}$/.test(id)) return null;
  const res = await api<{ title?: BdTitle }>(`${API}/titles/${id}`, 86400);
  return res?.title ?? null;
}

/** The AniList id a MangaBuddy title links to, if any. */
export function anilistIdOf(t: BdTitle): number | null {
  const url = t.trackers?.find((x) => x.slug === "anilist")?.url ?? "";
  return Number(url.match(/anilist\.co\/manga\/(\d+)/)?.[1]) || null;
}

/** True for a cover image on MangaBuddy's image servers ("rx.resmk.org/covers/…"); like pages, they want its Referer. */
export function isCoverUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && /^rx\.[a-z0-9-]+\.[a-z]{2,6}$/.test(u.hostname) && /^\/covers\/[0-9a-f]+\.(?:webp|jpe?g|png)$/i.test(u.pathname);
  } catch {
    return false;
  }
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
  const res = await fetch(`${BASE}/${m[1]}/${m[2]}`, { headers: { "User-Agent": UA, Accept: "text/html", Referer: `${BASE}/` }, next: { revalidate: 300 }, signal: AbortSignal.timeout(12_000) }).catch(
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

/** A card for the manga home's shelves (MangaBuddy titles link to /manga/bd-<id>, which goes to AniList when it can). */
export type FeedCard = {
  key: string;
  href: string;
  title: string;
  cover: string | null;
  /** "Manga", "Manhwa" or "Manhua". */
  type: string;
  /** Bottom-left badge ("Ch. 41"), bottom-right ("4.7k reads"). */
  left: string | null;
  right: string | null;
  /** ISO time of the chapter, when it's an update. */
  at: string | null;
};

// Adult titles stay off the home page, as AniList's are.
const ADULT = /\b(adult|smut|mature|hentai|yaoi|yuri|ecchi-hard|sexual-violence)\b/;
const typeOf = (genres: string) => (/manhua/.test(genres) ? "Manhua" : /manhwa|webtoon/.test(genres) ? "Manhwa" : "Manga");
const compact = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n));
const proxied = (u?: string | null) => (u && isCoverUrl(u) ? `/api/manga/image?u=${encodeURIComponent(u)}` : null);

type FeedTitle = { id: string; name: string; cover?: string; is_adult?: boolean; genre_slugs?: string | string[]; views_24h?: number; views_7d?: number };

/** Trending titles for "today" or "week", most viewed first, adult ones left out. */
export async function trendingTitles(window: "today" | "week"): Promise<FeedCard[]> {
  const res = await api<{ items?: FeedTitle[] }>(`${API}/trending/titles?limit=50${window === "week" ? "&window=week" : ""}`, 900);
  return (res?.items ?? [])
    .filter((t) => /^\w{1,24}$/.test(t.id) && !t.is_adult && !ADULT.test(String(t.genre_slugs ?? "")))
    .map((t) => {
      const views = window === "week" ? t.views_7d : t.views_24h;
      return {
        key: `bd-${t.id}`,
        href: `/manga/bd-${t.id}`,
        title: t.name,
        cover: proxied(t.cover),
        type: typeOf(String(t.genre_slugs ?? "")),
        left: null,
        right: views ? `${compact(views)} views` : null,
        at: null,
      };
    });
}

type HotChapter = { chapter?: { name?: string; url?: string }; reads_24h?: number; title?: FeedTitle & { genre_slugs?: string[] } };

/** The chapters read most in the last 24 hours, one per title, adult ones left out. */
export async function hotChapters(): Promise<FeedCard[]> {
  const res = await api<{ items?: HotChapter[] }>(`${API}/trending/chapters?limit=60`, 900);
  const seen = new Set<string>();
  const out: FeedCard[] = [];
  for (const h of res?.items ?? []) {
    const t = h.title;
    const genres = (t?.genre_slugs ?? []).join(",");
    if (!t || !/^\w{1,24}$/.test(t.id) || seen.has(t.id) || ADULT.test(genres)) continue;
    seen.add(t.id);
    const number = h.chapter && chapterNumber({ name: h.chapter.name, url: h.chapter.url });
    out.push({
      key: `bd-${t.id}`,
      href: `/manga/bd-${t.id}`,
      title: t.name,
      cover: proxied(t.cover),
      type: typeOf(genres),
      left: number ? `Ch. ${number}` : null,
      right: h.reads_24h ? `${compact(h.reads_24h)} reads` : null,
      at: null,
    });
  }
  return out;
}
