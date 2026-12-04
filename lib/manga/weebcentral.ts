// Chapters and pages from WeebCentral (https://weebcentral.com): plain server-rendered HTML. A
// series is known by its id ("01J76XYCPSY3C4BNPBRY8JMCBE"); its search, latest-updates, full
// chapter list and chapter image pages are small HTML fragments. Covers and page images load
// directly in the browser. Server only.

import type { MediaTitle } from "../anilist";
import type { LatestItem } from "./latest";
import type { Chapter } from "./mangadex";
import { decode, norm } from "./text";

const BASE = "https://weebcentral.com";
const HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Accept: "text/html",
  Referer: `${BASE}/`,
};

/** WeebCentral ids are ULIDs. */
const ID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
/** Our chapter ids look like "wc-01J76XZ666GREP4DQDKEP1YDZG": WeebCentral's chapter id with a prefix. */
export const CHAPTER_ID = /^wc-([0-9A-HJKMNP-TV-Z]{26})$/;

async function get(path: string, revalidate: number, extra: Record<string, string> = {}): Promise<string | null> {
  const res = await fetch(`${BASE}${path}`, { headers: { ...HEADERS, ...extra }, next: { revalidate }, signal: AbortSignal.timeout(12_000) }).catch(
    () => null,
  );
  return res?.ok ? res.text().catch(() => null) : null;
}

const coverOf = (id: string) => `https://temp.compsci88.com/cover/normal/${id}.webp`;

/** "Manhwa" / "Manhua" / anything else → the Type filter's label. */
const typeOf = (t: string | null | undefined) => (/manhwa/i.test(t ?? "") ? "Manhwa" : /manhua/i.test(t ?? "") ? "Manhua" : "Manga");

/** Newest chapters from the latest-updates page. */
export async function getLatestItems(pages = 2): Promise<LatestItem[]> {
  const htmls = await Promise.all(Array.from({ length: pages }, (_, i) => get(`/latest-updates/${i + 1}`, 300)));
  const items: LatestItem[] = [];
  for (const card of htmls.flatMap((h) => (h ?? "").split('<article class="bg-base-100').slice(1))) {
    const series = card.match(/href="\/series\/([0-9A-Z]{26})\//)?.[1];
    const chapter = card.match(/href="\/chapters\/([0-9A-Z]{26})"/)?.[1];
    const title = card.match(/data-tip="([^"]+)"/)?.[1] ?? card.match(/truncate font-semibold text-lg">\s*([^<]+?)\s*</)?.[1];
    const label = card.match(/<span>((?:Chapter|Episode)\s+[\d.]+)<\/span>/)?.[1];
    const at = card.match(/datetime="([^"]+)"/)?.[1];
    if (!series || !chapter || !title || !label || !at) continue;
    items.push({
      names: [decode(title)],
      chapterId: `wc-${chapter}`,
      number: label.replace(/^\D+/, ""),
      at,
      cover: coverOf(series),
      key: `wc-${series}`,
    });
  }
  return items;
}

/** Search results: id, title and cover. */
export async function searchTitles(q: string): Promise<{ id: string; title: string; cover: string }[]> {
  const html = await get(
    `/search/data?text=${encodeURIComponent(q)}&sort=Best%20Match&order=Descending&display_mode=Full%20Display`,
    3600,
    { "HX-Request": "true" },
  );
  if (!html) return [];
  const out: { id: string; title: string; cover: string }[] = [];
  const seen = new Set<string>();
  for (const [, id, title] of html.matchAll(/href="https:\/\/weebcentral\.com\/series\/([0-9A-Z]{26})\/[^"]*">[\s\S]*?alt="([^"]+?) cover"/g)) {
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id, title: decode(title), cover: coverOf(id) });
  }
  return out;
}

/** A series' details from its page. */
export async function getTitle(id: string): Promise<{
  title: string;
  altNames: string[];
  cover: string;
  description: string | null;
  genres: string[];
  status: string | null;
  year: number | null;
  type: string;
  authors: string[];
} | null> {
  if (!ID.test(id)) return null;
  const html = await get(`/series/${id}`, 3600);
  if (!html) return null;
  const title = html.match(/property="og:title" content="([^"]+?)(?: \| Weeb Central)?"/)?.[1];
  if (!title) return null;
  // The details list: "<strong>Type: </strong> Manhwa", "<strong>Tags(s): </strong> <a>Action</a>, …".
  const item = (label: string) => {
    const m = html.match(new RegExp(`<strong>${label}[^<]*</strong>([\\s\\S]*?)</li>`));
    return m ? m[1] : "";
  };
  const text = (s: string) => decode(s.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
  const list = (s: string) => [...s.matchAll(/<a[^>]*>([^<]+)<\/a>/g)].map((m) => decode(m[1]).trim()).filter(Boolean);
  const alt = item("Associated Name");
  return {
    title: decode(title),
    altNames: [...alt.matchAll(/<li>([^<]+)<\/li>/g)].map((m) => decode(m[1]).trim()),
    cover: coverOf(id),
    description: text(html.match(/<p class="whitespace-pre-wrap break-words">([\s\S]*?)<\/p>/)?.[1] ?? "") || null,
    genres: list(item("Tags")),
    status: text(item("Status")) || null,
    year: Number(text(item("Released"))) || null,
    type: typeOf(text(item("Type"))),
    authors: list(item("Author")),
  };
}

/** A series' chapters, oldest first (numbered ones; one per number). */
export async function titleChapters(id: string): Promise<Chapter[]> {
  if (!ID.test(id)) return [];
  const html = await get(`/series/${id}/full-chapter-list`, 600);
  if (!html) return [];
  const byNumber = new Map<string, Chapter>();
  for (const block of html.split('href="/chapters/').slice(1)) {
    const chapter = block.match(/^([0-9A-Z]{26})"/)?.[1];
    const label = block.match(/<span class="">([^<]+)<\/span>/)?.[1]?.trim();
    const number = label?.match(/(?:Chapter|Episode)\s+([\d.]+)/i)?.[1];
    if (!chapter || !number) continue;
    const n = String(Number(number));
    if (byNumber.has(n)) continue;
    const at = block.match(/datetime="([^"]+)"/)?.[1] ?? null;
    byNumber.set(n, { id: `wc-${chapter}`, number: n, title: null, pages: 0, group: null, publishedAt: at });
  }
  return [...byNumber.values()].sort((a, b) => parseFloat(a.number) - parseFloat(b.number));
}

/** Chapters for an AniList manga: a search result going by one of its names. */
export async function getChapters(title: MediaTitle): Promise<Chapter[]> {
  const wanted = new Set([title.english, title.romaji, title.native].filter(Boolean).map((t) => norm(t!)));
  for (const q of [title.english, title.romaji].filter(Boolean) as string[]) {
    const hit = (await searchTitles(q)).find((s) => wanted.has(norm(s.title)));
    if (hit) return titleChapters(hit.id);
  }
  return [];
}

/** Page image URLs for a chapter id, in order. */
export async function getChapterPages(chapterId: string): Promise<{ pages: string[]; number: string } | null> {
  const m = chapterId.match(CHAPTER_ID);
  if (!m) return null;
  const html = await get(`/chapters/${m[1]}/images?is_prev=False&current_page=1&reading_style=long_strip`, 600, {
    "HX-Request": "true",
    Referer: `${BASE}/chapters/${m[1]}`,
  });
  if (!html) return null;
  const pages = [...new Set([...html.matchAll(/src="(https:\/\/[^"]+\.(?:png|jpe?g|webp))"/gi)].map((x) => x[1]))].filter((u) => !/\/static\//.test(u));
  // Files are named "<chapter>-<page>": "0200-001.png" is chapter 200.
  const number = pages[0]?.match(/\/(\d{4})(?:\.(\d))?-\d+\.\w+$/);
  return pages.length ? { pages, number: number ? String(Number(`${number[1]}${number[2] ? `.${number[2]}` : ""}`)) : "" } : null;
}
