// Streams from AnimeHeaven (https://animeheaven.me), ported from Pal's Seanime extension.
// English-subbed anime as plain MP4 files. The site finds shows by name, so each call
// searches by the AniList titles.
//
// AnimeHeaven answers 400 to a request that carries a `Cf-Worker` header (Cloudflare adds one
// to every request a Worker's fetch makes) and to one marked `Sec-Fetch-Site: cross-site`
// (which every browser adds to a <video> embedded on another site). So its pages and files are
// fetched over a raw TLS socket, in custom-worker.ts (/api/aheaven, /api/tls): the Worker writes
// the HTTP request itself, neither header is there, and the full episode file comes back. The
// links are signed here with AUTH_SECRET, so only AnimeHeaven addresses can be reached and the
// strm.cx player's iframe can load them without the login.

import { getCloudflareContext } from "@opennextjs/cloudflare";
import { background, cached } from "../cache";
import { hasRedis, redisClient } from "../redis";
import { relayJson } from "../relay";
import type { AnimeRef, Audio, EpisodeInfo, SourceProvider, Stream } from "./types";
import { decodeHtml, titleScore, titlesOf } from "./util";

const BASE = "https://animeheaven.me";
/** Where this site answers; the signed routes live in the Worker (custom-worker.ts). */
const SITE = (process.env.MAYOI_ORIGIN ?? "https://mayoi.co").replace(/\/+$/, "");
/** A placeholder/ad clip is tens of KB; a real episode is well over this. */
const REAL_FILE_BYTES = 3_000_000;

const enc = new TextEncoder();
let key: Promise<CryptoKey> | null = null;

function hmacKey() {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET is not set");
  key ??= crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return key;
}

/** The signature custom-worker.ts checks for `url`. */
async function signature(url: string): Promise<string> {
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(), enc.encode(`ah:${url}`)));
  let s = "";
  for (const b of mac.subarray(0, 16)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

type SelfBinding = { fetch(input: string | URL | Request, init?: RequestInit): Promise<Response> };

/** A request to this Worker's own raw-socket route. It goes through the service binding, because
 * a Worker can't fetch its own zone over the public address (Cloudflare stops that as a loop:
 * error 1042). Off Cloudflare (`next dev`) it falls back to a plain request. */
async function ownWorker(link: string, init?: RequestInit): Promise<Response | null> {
  try {
    const { env } = await getCloudflareContext({ async: true });
    const binding = (env as { WORKER_SELF_REFERENCE?: SelfBinding }).WORKER_SELF_REFERENCE;
    if (binding) return await binding.fetch(link, init);
  } catch {
    // not running on Cloudflare
  }
  return fetch(link, init).catch(() => null);
}

/** One of the site's pages, read through the Worker's raw-socket route. `cookie` is for gate.php. */
async function page(path: string, revalidate: number, cookie?: string): Promise<string | null> {
  const target = `${BASE}/${path.replace(/^\/+/, "")}`;
  const params = new URLSearchParams({ u: target, s: await signature(target) });
  if (cookie) params.set("c", cookie);
  const res = await ownWorker(`${SITE}/api/aheaven?${params}`, {
    ...(revalidate ? { next: { revalidate } } : { cache: "no-store" as const }),
    signal: AbortSignal.timeout(20_000),
  });
  return res?.ok ? res.text().catch(() => null) : null;
}

/** How big a video file is (`status` 206 with a Content-Range total), without downloading it. */
async function fileSize(url: string): Promise<number> {
  const params = new URLSearchParams({ u: url, s: await signature(url), probe: "1" });
  const res = await ownWorker(`${SITE}/api/aheaven?${params}`, {
    cache: "no-store",
    signal: AbortSignal.timeout(5_000),
  });
  if (!res?.ok) return 0;
  const info = (await res.json().catch(() => null)) as { status?: number; length?: number } | null;
  return info && (info.status === 200 || info.status === 206) ? (info.length ?? 0) : 0;
}

/** The playable link for a video file: the Worker streams it, Range and all. */
async function videoLink(url: string): Promise<string> {
  const params = new URLSearchParams({ u: url, s: await signature(url) });
  return `/api/tls?${params}`;
}

type Hit = { path: string; title: string };

/** Search results: `<a href="anime.php?xxxxx"><img ... alt="Title">`. */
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

/** This episode's own MP4 links from the gate page. The gate lists the same file on several
 * hosts and adds `&error` / `&error2` to the ones that hand out an ad-sized placeholder on some
 * addresses; those go last, and the ones without a marker are tried first. */
function videoCandidates(html: string, key: string): string[] {
  const links = [...html.matchAll(/https:\/\/[a-z]+\.animeheaven\.me\/video\.mp4\?[a-z0-9&;]+/gi)].map((m) =>
    m[0].replace(/&amp;/gi, "&"),
  );
  const byUrl = new Map<string, number>();
  for (const link of links) {
    const url = link.replace(/&error\d*$/i, "");
    if (!url.includes(key)) continue;
    const rank = /&error\d*$/i.test(link) ? 1 : 0;
    byUrl.set(url, Math.min(byUrl.get(url) ?? rank, rank));
  }
  return [...byUrl.entries()].sort((a, b) => a[1] - b[1]).map(([url]) => url);
}

/** Whether the file really starts a video: some hosts answer the size probe and then hand out a
 * dead link or an error page, and a player given one of those just spins. */
async function starts(url: string): Promise<boolean> {
  const res = await ownWorker(`${SITE}${await videoLink(url)}`, {
    headers: { Range: "bytes=0-1023" },
    cache: "no-store",
    signal: AbortSignal.timeout(6_000),
  });
  if (!res || !(res.ok || res.status === 206)) return false;
  // Read only the first chunk: some hosts ignore Range and would send the whole episode.
  const reader = res.body?.getReader();
  let first: Uint8Array | undefined;
  try {
    first = (await reader?.read())?.value;
  } catch {
    return false;
  } finally {
    await reader?.cancel().catch(() => null);
  }
  if (!first || first.length === 0) return false;
  // A real MP4 begins with its container ("ftyp"); an error page begins with markup.
  return !/^(?:<!doctype|<html|<head|error)/i.test(new TextDecoder().decode(first.subarray(0, 8)));
}

/** The first candidate that really is a full episode (some hosts serve the site's splash clip). */
async function playableFile(urls: string[]): Promise<string | null> {
  const sized = await Promise.all(urls.slice(0, 6).map(async (url) => ({ url, bytes: await fileSize(url) })));
  const ordered = [
    ...sized.filter((c) => c.bytes >= REAL_FILE_BYTES),
    // A zero-byte probe means the size check failed, not that the file is small: try it before
    // a host that reported a splash-clip size.
    ...sized.filter((c) => c.bytes === 0),
    ...sized.filter((c) => c.bytes > 0 && c.bytes < REAL_FILE_BYTES),
  ].map((c) => c.url);
  // Check the best few at once (reading only each file's first chunk): a host that can't start
  // this episode is a dead end, and trying them in turn would make the wait add up.
  const checks = await Promise.all(
    ordered.slice(0, 6).map(async (url) => ({ url, ok: await starts(url).catch(() => false) })),
  );
  return checks.find((c) => c.ok)?.url ?? null;
}

export const animeHeavenProvider: SourceProvider = {
  id: "animeheaven",
  name: "AnimeHeaven",
  audio: ["sub"],
  // Its subtitles are burned into the video.
  tags: ["h-sub"],

  isEnabled() {
    return !!process.env.AUTH_SECRET;
  },

  async getEpisodes(anime: AnimeRef): Promise<EpisodeInfo[]> {
    // The Render service does the whole search → show page lookup in one call (see anilist-proxy/aheaven.mjs).
    const titles = titlesOf(anime).slice(0, 4);
    const fast = await cached(
      `aheaven:eps:${anime.id}`,
      { fresh: 600, keep: 86_400, freshFor: (n: number[] | null) => (n?.length ? 600 : 60), persist: (n: number[] | null) => !!n?.length },
      async () => (await relayJson<{ numbers: number[] }>("/aheaven", { op: "episodes", titles }, 20_000))?.numbers ?? null,
    ).catch(() => null);
    if (fast?.length) return fast.map((number) => ({ number }));
    const hit = await findShow(anime);
    if (!hit) return [];
    const html = await page(hit.path, 600);
    return html ? parseEpisodes(html) : [];
  },

  async getStream(anime: AnimeRef, episode: number, _audio: Audio = "sub"): Promise<Stream | null> {
    // One call to the Render service finds the playable file (a few seconds shorter than the chain below, which
    // is kept as the fallback). Its link works from any address, and the Worker still streams the bytes.
    const quick = await resolveFast(anime, episode);
    if (quick) {
      // The next episode is the likeliest thing to be asked for: have Render find its file now, so it's ready.
      background(resolveFast(anime, episode + 1).catch(() => null));
      return { sources: [{ url: await videoLink(quick), type: "mp4", quality: "auto", hardSub: true }], subtitles: [] };
    }
    return legacyStream(anime, episode);
  },
};

const FILE_LINK = /^https:\/\/[a-z0-9]+\.animeheaven\.me\/video\.mp4\?[a-z0-9&;=]+$/i;

/**
 * The episode's file link from one call to the Render service. The show's page address is remembered for a week,
 * so later episodes skip the search; Render keeps each file link a few minutes, so a repeat or the next
 * episode (see getStream) is answered at once.
 */
async function resolveFast(anime: AnimeRef, episode: number): Promise<string | null> {
  const showKey = `aheaven:show:${anime.id}`;
  let show: string | null = null;
  if (hasRedis()) show = await redisClient().get<string>(showKey).catch(() => null);
  const out = await relayJson<{ file: string | null; show?: string | null }>(
    "/aheaven",
    { op: "resolve", titles: titlesOf(anime).slice(0, 4), episode, ...(show ? { show } : {}) },
    25_000,
  );
  if (out?.show && out.show !== show && hasRedis()) background(redisClient().set(showKey, out.show, { ex: 7 * 86400 }).then(() => null).catch(() => null));
  return out?.file && FILE_LINK.test(out.file) ? out.file : null;
}

/** The step-by-step lookup from the Worker itself (raw sockets): the fallback, and the "before" in the speed check. */
async function legacyStream(anime: AnimeRef, episode: number): Promise<Stream | null> {
  const hit = await findShow(anime);
  if (!hit) return null;
  const show = await page(hit.path, 600);
  const key = show ? episodeKey(show, episode) : null;
  if (!key) return null;
  const gate = await page("gate.php", 0, `key=${key}`);
  const urls = gate ? videoCandidates(gate, key) : [];
  const file = urls.length ? await playableFile(urls) : null;
  if (!file) return null;
  return { sources: [{ url: await videoLink(file), type: "mp4", quality: "auto", hardSub: true }], subtitles: [] };
}

/**
 * Times both ways of finding one AnimeHeaven episode (for /api/health): the Render service's single call, and the
 * old chain run from the Worker. Reports how long each took and whether it found a file, never the file itself.
 */
export async function timeLookups(anime: AnimeRef, episode: number) {
  // The episode list first, as the watch page asks for it before anything plays: Render keeps the search and the
  // show page from it, so the lookup below starts from there (this is what a viewer actually waits for).
  const l0 = Date.now();
  await relayJson("/aheaven", { op: "episodes", titles: titlesOf(anime).slice(0, 4) }, 30_000);
  const listMs = Date.now() - l0;
  const t0 = Date.now();
  const raw = await relayJson<{ file: string | null; ms?: Record<string, unknown> }>(
    "/aheaven",
    { op: "resolve", titles: titlesOf(anime).slice(0, 4), episode },
    30_000,
  );
  const quick = raw?.file ?? null;
  const quickMs = Date.now() - t0;
  const t1 = Date.now();
  const old = await legacyStream(anime, episode).catch(() => null);
  return { render: { listMs, ms: quickMs, found: !!quick, steps: raw?.ms ?? null }, workerChain: { ms: Date.now() - t1, found: !!old } };
}
