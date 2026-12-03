// Chapters and pages from MangaDot (https://mangadot.net), ported from Pal's Seanime
// extension. A JSON API carries search, chapter lists and a chapter's pages; the site is
// behind Cloudflare's bot check, which refuses the Worker's requests, so every call goes
// through AniFlow (/api/proxy) and its browser-like client. Page images are hotlink
// protected too, so they are handed out as AniFlow /api/img URLs. Server only.

import type { MediaTitle } from "../anilist";
import type { Chapter } from "./mangadex";
import { norm } from "./text";
import { titleScore } from "../sources/util";

const BASE = "https://mangadot.net";
const API_BASE = (process.env.ANIFLOW_BASE_URL ?? "").replace(/\/+$/, "");
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
export const REFERER = `${BASE}/`;

/** Our chapter ids look like "md-3202059": MangaDot's upload id with a prefix. */
export const CHAPTER_ID = /^md-(\d+)$/;

type Hit = {
  id: number;
  title: string;
  title_romanized?: string | null;
  title_native?: string | null;
};

type MdChapter = {
  id: number;
  chapter_number: number;
  chapter_title?: string | null;
  language?: string | null;
  group_name?: string | null;
  scanlator_name?: string | null;
  date_added?: string | null;
  page_count?: number | null;
};

type MdImages = {
  chapter?: { chapter_number?: string | number | null };
  images?: { url?: string; w?: number; h?: number }[];
};

/** One API call through AniFlow, which can pass MangaDot's Cloudflare check. */
async function api<T>(path: string, revalidate: number): Promise<T | null> {
  if (!API_BASE) return null;
  const headers = btoa(unescape(encodeURIComponent(JSON.stringify({ "User-Agent": UA, Accept: "application/json", Referer: REFERER }))));
  const url = `${API_BASE}/api/proxy?url=${encodeURIComponent(`${BASE}${path}`)}&h=${encodeURIComponent(headers)}`;
  const res = await fetch(url, { next: { revalidate }, signal: AbortSignal.timeout(30000) }).catch(() => null);
  return res?.ok ? ((await res.json().catch(() => null)) as T | null) : null;
}

/** The MangaDot title best matching an AniList manga, or null without a close title. */
async function findTitle(title: MediaTitle): Promise<Hit | null> {
  const wanted = [title.english, title.romaji, title.native].filter((t): t is string => !!t);
  const seen = new Set<number>();
  let best: Hit | null = null;
  let bestScore = 0;
  for (const q of [title.english, title.romaji].filter((t): t is string => !!t)) {
    const res = await api<{ manga_list?: Hit[] }>(`/api/search?search=${encodeURIComponent(q)}&sortBy=relevance&sortOrder=desc&limit=20`, 86400);
    for (const hit of res?.manga_list ?? []) {
      if (!hit?.id || seen.has(hit.id)) continue;
      seen.add(hit.id);
      const names = [hit.title, hit.title_romanized, hit.title_native].filter((n): n is string => !!n);
      if (names.some((n) => wanted.some((w) => norm(w) === norm(n)))) return hit;
      const score = Math.max(...names.map((n) => titleScore(n, wanted)), 0);
      if (score > bestScore) {
        best = hit;
        bestScore = score;
      }
    }
  }
  return bestScore >= 0.5 ? best : null;
}

/** "Chapter 12: The Gate" → "The Gate"; a plain "Chapter 12" has no extra name. */
function chapterName(raw: string | null | undefined, number: string): string | null {
  if (!raw) return null;
  const name = raw
    .replace(/^\s*(?:chapter|chap|episode|ep|ch\.?)\s*[\d.]+\s*[-:–]?\s*/i, "")
    .trim();
  if (!name || norm(name) === norm(raw) || (number && name === number)) return null;
  return name;
}

/** The number as the reader shows it: 12, 12.5 (never 12.50). */
const num = (n: number | string) => String(Number(n));

/** English chapters MangaDot has for an AniList manga, oldest first (one per number). */
export async function getChapters(title: MediaTitle): Promise<Chapter[]> {
  const hit = await findTitle(title);
  return hit ? titleChapters(String(hit.id)) : [];
}

/** A MangaDot title's English chapters, oldest first (one per number, the fullest upload kept). */
export async function titleChapters(id: string): Promise<Chapter[]> {
  if (!/^\d+$/.test(id)) return [];
  const list = await api<MdChapter[]>(`/api/manga/${id}/chapters/list`, 600);
  const byNumber = new Map<string, { chapter: MdChapter; number: string }>();
  for (const c of list ?? []) {
    if ((c.language ?? "").toLowerCase() !== "en") continue;
    if (c.chapter_number == null || !Number.isFinite(Number(c.chapter_number))) continue;
    if ((c.page_count ?? 0) === 0) continue;
    const number = num(c.chapter_number);
    const prev = byNumber.get(number);
    if (!prev || (c.page_count ?? 0) > (prev.chapter.page_count ?? 0)) byNumber.set(number, { chapter: c, number });
  }
  return [...byNumber.values()]
    .map(({ chapter: c, number }) => ({
      id: `md-${c.id}`,
      number,
      title: chapterName(c.chapter_title, number),
      pages: c.page_count ?? 0,
      group: c.group_name ?? c.scanlator_name ?? null,
      publishedAt: c.date_added ?? null,
    }))
    .sort((a, b) => parseFloat(a.number) - parseFloat(b.number));
}

/** Page image URLs (through AniFlow, which sends MangaDot's Referer) for a chapter id. */
export async function getChapterPages(chapterId: string): Promise<{ pages: string[]; number: string } | null> {
  const m = chapterId.match(CHAPTER_ID);
  if (!m || !API_BASE) return null;
  const res = await api<MdImages>(`/api/uploads/${m[1]}/images`, 300);
  const pages = (res?.images ?? [])
    .map((i) => i?.url)
    .filter((u): u is string => !!u)
    .filter((u) => /^\/chapters\/.+\.(?:webp|jpe?g|png)$/i.test(u))
    .map((u) => `${API_BASE}/api/img?url=${encodeURIComponent(`${BASE}${u}`)}&referer=${encodeURIComponent(REFERER)}`);
  const number = res?.chapter?.chapter_number != null ? num(res.chapter.chapter_number) : "";
  return pages.length ? { pages, number } : null;
}

/** True for a page image on MangaDot (used by the pages route's allowlist). */
export function isImageUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && u.hostname === "mangadot.net" && /^\/chapters\/.+\.(?:webp|jpe?g|png)$/i.test(u.pathname);
  } catch {
    return false;
  }
}
