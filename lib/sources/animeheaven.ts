// Streams from AnimeHeaven (https://animeheaven.me), ported from Pal's Seanime extension.
// English-subbed anime as plain MP4 files. The site finds shows by name, so each call
// searches by the AniList titles. AnimeHeaven blocks datacenter IPs ("Overflow Search
// Results"), so its pages are read through Jina Reader on AniFlow (/api/reader), which
// also replays the gate.php Cookie. The MP4 hosts hand datacenter IPs (the AniFlow proxy
// included) a short "Watch episode on AnimeHeaven.Me" placeholder instead of the episode,
// but serve the real file to viewers' own connections whatever the Referer, so the browser
// loads it directly. They only send CORS headers for animeheaven.me, hence `noCors`.
// As of Dec 2026 they also answer 403 to any request a browser marks `Sec-Fetch-Site:
// cross-site` (every <video> on another site), so the provider is unregistered in index.ts
// until it can be played from here.

import type { AnimeRef, Audio, EpisodeInfo, SourceProvider, Stream } from "./types";
import { ANIFLOW_BASE, decodeHtml, getText, titleScore, titlesOf } from "./util";

const BASE = "https://animeheaven.me";
const READER = `${ANIFLOW_BASE}/api/reader`;

type Hit = { path: string; title: string };

/** One of the site's pages, read through Jina on AniFlow. `cookie` is for gate.php. */
async function page(path: string, ttl: number, cookie?: string): Promise<string | null> {
  if (!ANIFLOW_BASE) return null;
  const params = new URLSearchParams({ url: `${BASE}/${path}`, ttl: String(ttl) });
  if (cookie) params.set("cookie", cookie);
  return getText(`${READER}?${params}`, {}, ttl);
}

/** Search results: `<a href="anime.php?xxxxx"><img ... alt="Title">` (quotes vary by reader). */
function parseSearch(html: string): Hit[] {
  const hits: Hit[] = [];
  for (const m of html.matchAll(/<a\s+href=["'](anime\.php\?[a-z0-9]+)["'][^>]*>\s*<img[^>]*\balt=["']([^"']*)["']/gi)) {
    hits.push({ path: m[1], title: decodeHtml(m[2]) });
  }
  return hits;
}

/** The show whose title best matches this AniList entry. */
async function findShow(anime: AnimeRef): Promise<Hit | null> {
  const titles = titlesOf(anime);
  const seen = new Set<string>();
  let best: Hit | null = null;
  let bestScore = 0;
  for (const title of titles.slice(0, 3)) {
    const html = await page(`search.php?s=${encodeURIComponent(title)}`, 3600);
    if (!html) continue;
    for (const hit of parseSearch(html)) {
      if (seen.has(hit.path)) continue;
      seen.add(hit.path);
      const score = titleScore(hit.title, titles);
      if (score > bestScore) {
        best = hit;
        bestScore = score;
      }
    }
    if (bestScore >= 0.9) break;
  }
  return bestScore >= 0.5 ? best : null;
}

/** The gate key for one episode number, from a show page. */
function episodeKey(html: string, episode: number): string | null {
  for (const m of html.matchAll(
    /<a\b([^>]*\bid\s*=\s*["'][^"']+["'][^>]*)>[\s\S]*?<div[^>]*\bwatch2\b[^>]*>\s*(\d+(?:\.\d+)?)\s*<\/div>[\s\S]*?<\/a>/gi,
  )) {
    if (Number(m[2]) !== episode) continue;
    const key = m[1].match(/\bid\s*=\s*["']([^"']+)["']/i)?.[1];
    if (key) return key;
  }
  return null;
}

/** Every episode the show page lists, oldest first. */
function parseEpisodes(html: string): EpisodeInfo[] {
  const byNumber = new Map<number, EpisodeInfo>();
  for (const m of html.matchAll(
    /<a\b([^>]*\bid\s*=\s*["'][^"']+["'][^>]*)>[\s\S]*?<div[^>]*\bwatch2\b[^>]*>\s*(\d+(?:\.\d+)?)\s*<\/div>[\s\S]*?<\/a>/gi,
  )) {
    const number = Number(m[2]);
    if (!Number.isFinite(number) || number <= 0 || byNumber.has(number)) continue;
    byNumber.set(number, { number });
  }
  return [...byNumber.values()].sort((a, b) => a.number - b.number);
}

/** The MP4 from a gate.php page: this episode's own link (some ads share the page), on the
 * best host. The gate lists the same file on several hosts and marks the slower ones with
 * `&error`, though they still serve it. ax.* is the gate's main host (Dec 2026); rt.* has
 * been dead. An unknown new host is tried before rt.*. */
function videoUrl(html: string, key: string): string | null {
  const links = [...html.matchAll(/https:\/\/[a-z]+\.animeheaven\.me\/video\.mp4\?[a-z0-9&;]+/gi)].map((m) =>
    m[0].replace(/&amp;/gi, "&"),
  );
  const order = ["ax", "ck", "ct", "rk"];
  const rank = (u: string) => {
    const i = order.indexOf(new URL(u).hostname.split(".")[0]);
    return (i < 0 ? order.length : i) + (/&error\d*$/i.test(u) ? 0.5 : 0);
  };
  const url = links.filter((u) => u.includes(key)).sort((a, b) => rank(a) - rank(b))[0] ?? links[0];
  return url ? url.replace(/&error\d*$/i, "") : null;
}

export const animeHeavenProvider: SourceProvider = {
  id: "animeheaven",
  name: "AnimeHeaven",
  audio: ["sub"],
  tags: ["s-sub"],

  isEnabled() {
    return !!ANIFLOW_BASE;
  },

  async getEpisodes(anime: AnimeRef): Promise<EpisodeInfo[]> {
    const hit = await findShow(anime);
    if (!hit) return [];
    const html = await page(hit.path, 600);
    return html ? parseEpisodes(html) : [];
  },

  async getStream(anime: AnimeRef, episode: number, _audio: Audio = "sub"): Promise<Stream | null> {
    const hit = await findShow(anime);
    if (!hit) return null;
    const show = await page(hit.path, 600);
    const key = show ? episodeKey(show, episode) : null;
    if (!key) return null;
    const gate = await page("gate.php", 0, `key=${key}`);
    const url = gate ? videoUrl(gate, key) : null;
    if (!url) return null;
    return { sources: [{ url, type: "mp4", quality: "auto", noCors: true }], subtitles: [] };
  },
};
