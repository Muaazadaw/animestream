// Helpers shared by the scraped streaming providers: title matching (they all find
// shows by name rather than by AniList id) and the AniFlow proxy (our own API, hosted on Vercel), which
// carries the Referer headers and unscrambles the HLS these sites hand out.

import type { AnimeRef } from "./types";

export const ANIFLOW_BASE = (process.env.ANIFLOW_BASE_URL ?? "").replace(/\/+$/, "");

export const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

/** A title reduced for comparison: lowercase letters and digits, single spaces. */
export const norm = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** Every title AniList has for this anime, the display one first. */
export function titlesOf(anime: AnimeRef): string[] {
  return [...new Set([anime.title, ...(anime.titles ?? [])].map((t) => t?.trim()).filter((t): t is string => !!t))];
}

/** How well `title` matches the wanted titles (0–1). Exact and prefix matches score highest. */
export function titleScore(title: string, wanted: string[]): number {
  const n = norm(title);
  if (!n) return 0;
  const words = new Set(n.split(" "));
  const season = (s: string) => s.match(/\b(?:season\s*(\d+)|(\d+)(?:st|nd|rd|th)\s+season)\b/);
  const wantedSeason = (s: string) => {
    const m = season(s);
    return m ? (m[1] ?? m[2]) : "";
  };
  let best = 0;
  for (const raw of wanted) {
    const m = norm(raw);
    if (!m) continue;
    if (m === n) return 1;
    if (m.startsWith(`${n} `) || n.startsWith(`${m} `)) best = Math.max(best, 0.92);
    // Season suffixes ("Season 2", "2nd Season") must agree, or a search for the first
    // season would happily return the third.
    const a = wantedSeason(n);
    const b = wantedSeason(m);
    if (a && b && a !== b) continue;
    const mw = [...new Set(m.split(" "))];
    let hit = 0;
    for (const w of mw) if (words.has(w)) hit++;
    best = Math.max(best, (hit / mw.length) * 0.8);
  }
  return best;
}

/** The best-matching item (≥ 0.5), or null when nothing is close enough. */
export function pickBest<T>(items: T[], getTitle: (item: T) => string | null | undefined, titles: string[]): T | null {
  let best: T | null = null;
  let score = 0;
  for (const item of items) {
    const s = titleScore(getTitle(item) ?? "", titles);
    if (s > score) {
      score = s;
      best = item;
    }
  }
  return score >= 0.5 ? best : null;
}

/** An AniFlow proxy URL for a page or file that only its own site's Referer may load. */
export function proxied(url: string, headers: Record<string, string> = {}): string {
  if (!ANIFLOW_BASE) return url;
  const h = btoa(unescape(encodeURIComponent(JSON.stringify(headers))));
  return `${ANIFLOW_BASE}/api/proxy?url=${encodeURIComponent(url)}&h=${encodeURIComponent(h)}`;
}

/** An AniFlow HLS proxy URL: rewrites the playlist and its segments, keeping the Referer. */
export function proxiedHls(url: string, referer: string): string {
  if (!ANIFLOW_BASE) return url;
  const params = new URLSearchParams({ url, referer, origin: new URL(referer).origin });
  return `${ANIFLOW_BASE}/api/proxy/m3u8?${params}`;
}

/** A source site that hasn't answered by now isn't going to: give up and free the connection. */
const FETCH_TIMEOUT_MS = 12_000;

/** GET a page as text. `revalidate` > 0 keeps it in Next's data cache for that many seconds. */
export async function getText(
  url: string,
  headers: Record<string, string> = {},
  revalidate = 0,
): Promise<string | null> {
  const res = await fetch(url, {
    headers: { "User-Agent": BROWSER_UA, ...headers },
    ...(revalidate ? { next: { revalidate } } : { cache: "no-store" as const }),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  }).catch(() => null);
  return res?.ok ? res.text().catch(() => null) : null;
}

/** GET JSON, with the same caching rules. */
export async function getJson<T>(
  url: string,
  headers: Record<string, string> = {},
  revalidate = 0,
): Promise<T | null> {
  const res = await fetch(url, {
    headers: { "User-Agent": BROWSER_UA, ...headers },
    ...(revalidate ? { next: { revalidate } } : { cache: "no-store" as const }),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  }).catch(() => null);
  return res?.ok ? ((await res.json().catch(() => null)) as T | null) : null;
}

/** HTML entity decoding for the handful of entities the sites use. */
export const decodeHtml = (s: string) =>
  s
    .replace(/&#0?39;/g, "'")
    .replace(/&#0?34;|&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .trim();
