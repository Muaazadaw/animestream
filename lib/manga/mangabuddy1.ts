// Chapters and pages from mangabuddy1.co.uk ("MangaBuddy UK" here, a different site from the
// MangaBuddy at mangak.io in mangabuddy.ts). Plain server-rendered pages: its latest-updates and
// search pages carry their lists (search as inline JSON), a series page its details, and a
// JSON endpoint the chapter list. Covers and page images load directly in the browser.
// A title is known by its slug ("solo-leveling"); its page URL adds a hash ("solo-leveling.ZDNrLw")
// that the plain slug redirects to. Server only.

import type { MediaTitle } from "../anilist";
import type { LatestItem } from "./latest";
import type { Chapter } from "./mangadex";
import { decode, norm } from "./text";

const BASE = "https://mangabuddy1.co.uk";
const HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Accept: "text/html,application/json",
  Referer: `${BASE}/`,
};

const SLUG = /^[a-z0-9-]{1,160}$/;
/** Our chapter ids look like "mu-solo-leveling.chapter-12": the series slug and the chapter's slug. */
export const CHAPTER_ID = /^mu-([a-z0-9-]{1,160})\.(chapter-[a-z0-9-]{1,40})$/;

async function get(path: string, revalidate: number): Promise<string | null> {
  const res = await fetch(`${BASE}${path}`, { headers: HEADERS, next: { revalidate }, signal: AbortSignal.timeout(12_000) }).catch(() => null);
  return res?.ok ? res.text().catch(() => null) : null;
}

/** "manhwa" / "Manwha" / "manga" → the Type filter's label. */
export function typeOf(kind: string | null | undefined): string {
  const k = (kind ?? "").toLowerCase();
  if (/manhwa|manwha/.test(k)) return "Manhwa";
  if (/manhua/.test(k)) return "Manhua";
  return "Manga";
}

const SITE_OFFSET_MS = 7 * 3600_000;

/** Newest chapters from the first few latest-updates pages (adult titles, most of them, left out). */
export async function getLatestItems(pages = 3): Promise<LatestItem[]> {
  const htmls = await Promise.all(Array.from({ length: pages }, (_, i) => get(`/latest-updates${i ? `?page=${i + 1}` : ""}`, 300)));
  const items: LatestItem[] = [];
  for (const card of htmls.flatMap((html) => (html ?? "").split("data-time=").slice(1))) {
    if (/nsfw-overlay|nsfw-blur/.test(card.slice(0, 2500))) continue;
    const raw = card.match(/^"([^"]+)"/)?.[1];
    // The site stamps these with its own local time (UTC+7) but writes "Z": read as UTC they land
    // hours in the future, so every card said "1m ago" and sorted above everything else.
    const at = raw && Number.isFinite(Date.parse(raw)) ? new Date(Math.min(Date.parse(raw) - SITE_OFFSET_MS, Date.now())).toISOString() : null;
    const title = card.match(/title="([^"]+)"\s+href="https:\/\/mangabuddy1\.co\.uk\/series\/[^"]+"/)?.[1];
    const href = card.match(/href="https:\/\/mangabuddy1\.co\.uk\/series\/([a-z0-9-]+)(?:\.[A-Za-z0-9]+)?"/)?.[1];
    const chapter = card.match(/\/series\/[^"/]+\/(chapter-[a-z0-9-]+)"/)?.[1];
    const cover = card.match(/data-src="(https:\/\/[^"]+\/thumb\/[^"]+)"/)?.[1] ?? null;
    if (!at || !title || !href || !chapter || !SLUG.test(href)) continue;
    const number = chapter.replace(/^chapter-/, "").replace(/-/g, ".");
    items.push({ names: [decode(title)], chapterId: `mu-${href}.${chapter}`, number, at, cover, key: `mu-${href}` });
  }
  return items;
}

type Comic = { title: string; slug: string; image?: string | null; status?: string | null; kind?: string | null };

/** Search results (the page carries them as inline JSON). */
export async function searchTitles(q: string): Promise<Comic[]> {
  const html = await get(`/series?searchTerm=${encodeURIComponent(q)}`, 3600);
  const json = html?.match(/window\.comicsData\s*=\s*(\[[\s\S]*?\]);/)?.[1];
  if (!json) return [];
  try {
    return (JSON.parse(json) as Comic[]).filter((c) => c?.title && SLUG.test(c.slug ?? ""));
  } catch {
    return [];
  }
}

/** A title's details from its series page. */
export async function getTitle(slug: string): Promise<{
  title: string;
  cover: string | null;
  description: string | null;
  status: string | null;
  kind: string | null;
} | null> {
  if (!SLUG.test(slug)) return null;
  const html = await get(`/series/${slug}`, 3600);
  if (!html) return null;
  const field = (k: string) => html.match(new RegExp(`window\\.seriesData\\s*=\\s*\\{[\\s\\S]*?\\b${k}:\\s*"((?:[^"\\\\]|\\\\.)*)"`))?.[1] ?? null;
  const title = field("title") ?? html.match(/property="og:title" content="(?:Read )?([^"]+?)(?: Online)?(?: \| MangaBuddy)?"/)?.[1];
  if (!title) return null;
  const desc = html.match(/property="og:description" content="([^"]*)"/)?.[1] ?? "";
  return {
    title: decode(title),
    cover: (field("cover") ?? html.match(/property="og:image" content="([^"]+)"/)?.[1] ?? "").replace(/\\\//g, "/") || null,
    description: decode(desc).replace(/\s*Read the latest chapters online for free at MangaBuddy\.?\s*$/i, "").trim() || null,
    status: field("status"),
    kind: field("kind"),
  };
}

type RawChapter = { chapter_name?: string; chapter_slug?: string; chapter_num?: number | string; updated_at?: string };

/** A title's chapters, oldest first. */
export async function titleChapters(slug: string): Promise<Chapter[]> {
  if (!SLUG.test(slug)) return [];
  const text = await get(`/get-chapter-list?slug=${encodeURIComponent(slug)}`, 600);
  let data: RawChapter[] = [];
  try {
    data = (JSON.parse(text ?? "{}") as { data?: RawChapter[] }).data ?? [];
  } catch {
    return [];
  }
  const seen = new Set<string>();
  const out: Chapter[] = [];
  for (const c of data) {
    if (!c.chapter_slug || !/^chapter-[a-z0-9-]{1,40}$/.test(c.chapter_slug)) continue;
    const number = String(Number(c.chapter_num ?? c.chapter_slug.replace(/^chapter-/, "").replace(/-/g, ".")));
    if (number === "NaN" || seen.has(number)) continue;
    seen.add(number);
    const name = (c.chapter_name ?? "").replace(/^Chapter\s+[\d.]+\s*[:-]?\s*/i, "").trim();
    out.push({ id: `mu-${slug}.${c.chapter_slug}`, number, title: name || null, pages: 0, group: null, publishedAt: c.updated_at ?? null });
  }
  return out.sort((a, b) => parseFloat(a.number) - parseFloat(b.number));
}

/** Chapters for an AniList manga: a search result going by one of its names. */
export async function getChapters(title: MediaTitle): Promise<Chapter[]> {
  const wanted = new Set([title.english, title.romaji, title.native].filter(Boolean).map((t) => norm(t!)));
  for (const q of [title.english, title.romaji].filter(Boolean) as string[]) {
    const hit = (await searchTitles(q)).find((c) => wanted.has(norm(c.title)));
    if (hit) return titleChapters(hit.slug);
  }
  return [];
}

/** True for a page image or cover on the site's image CDN. */
export function isImageUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && /(^|\.)sags2mobile\.com$/.test(u.hostname) && /\.(?:webp|jpe?g|png)$/i.test(u.pathname);
  } catch {
    return false;
  }
}

/** Page image URLs for a chapter id, in order. */
export async function getChapterPages(chapterId: string): Promise<{ pages: string[]; number: string } | null> {
  const m = chapterId.match(CHAPTER_ID);
  if (!m) return null;
  const html = await get(`/series/${m[1]}/${m[2]}`, 600);
  if (!html) return null;
  const num = m[2].replace(/^chapter-/, "");
  // Images live at <cdn>/<slug>/<chapter>/<n>.webp; the page lists some twice (src and data-src).
  const pages = [
    ...new Set(
      [...html.matchAll(/(?:src|data-src)="(https:\/\/[^"]+\/[a-z0-9-]+\/[^"/]+\/\d+\.(?:webp|jpe?g|png))"/gi)]
        .map((x) => x[1])
        .filter((u) => isImageUrl(u) && !/\/thumb\//.test(u)),
    ),
  ];
  return pages.length ? { pages, number: num.replace(/-/g, ".") } : null;
}
