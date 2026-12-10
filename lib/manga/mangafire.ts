// Chapters and pages from MangaFire (https://mangafire.to), ported from dip-land's Seanime
// provider. Its API is signed: every /api request carries a `vrf` token computed from the path
// and query with a three-stage table cipher (below), so there is nothing to scrabble out of HTML.
// A manga is matched to AniList by exact title.
//
// mangafire.to answers Cloudflare Workers with an nginx 404, and its page CDN (mfcdn*.xyz) with
// a bot block, so both go through a relay: the owner's own machine first (manga-relay/, its home
// connection is the only one the CDN trusts), then the Render relay. Server only.

import type { MediaTitle } from "../anilist";
import type { Chapter } from "./mangadex";
import type { LatestItem } from "./latest";
import { decode, norm } from "./text";
import { homeRelayConfigured, homeRelayed, relayConfigured, relayedText } from "../relay";

const BASE = "https://mangafire.to";
export const REFERER = `${BASE}/`;
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
/** The API's largest page; a long-running series still needs a few. */
const PAGE_SIZE = 200;
/** Stop after this many pages (4,000 chapters): nothing real is longer. */
const MAX_PAGES = 20;

/** Our chapter ids look like "mf-4954917": MangaFire's own chapter id with a prefix. */
export const CHAPTER_ID = /^mf-(\d+)$/;

const tables: Record<number, string> = {
  1: "yINlmUNho8VYJT+ibTIP+9ESiULpVEtMOoD6U6lRE0R/xwXo/Xp9NrUgC4cw/Lmo33vUyjUE40kUoEWIr/fxfNNcq2s79ShQ5NhNrFnJ4hXPwOu/SuXzIbuTQKGFvfm08E9jvCfqAtoDqvQq3dVWPQFmJjgvkISBeXY3BgANR+yVnjGbcxZ47d6kLNfZPIayTq3/YGySb1KuVZodWp/WGNAO5pfMcpaK53Hhs0allBszaMaxuouOwdxbwgxIw6YunSsXjI05Yi0j9j4eHKfSXR8Ifo/Od+8iamRfCXTyvm7NGRGYdcQ0ywcK/u6RXhrbcCm4t2eCtrDgQVecJGkQ+A==",
  2: "IUFltCxD3Oc2cwCgkJffthaOg9cgPUb0LgW6H/VtfcF0kc5F25t+aWj6JH9VOhOaY0rAFdUxlDnl5BLNvwEJvQtP5qcw7vdb/K+chnbwnspSHT8mz5lqwz41TezG0hkO06FTjJZhsyNuFLDpD2ZZxQj/QIRcF90zpmQ7Byu483WsQqUE0C342HL+JXngRB6fRzxRyVTaKu83h7UYTJ0QMt6ixFh6S3F8gqkKwrGTL3jHNBsD45UnifK8+RGtishQV2K3rujLKEkiZxpr2dYcudFW4oFsDKhad3CLBvuyTqsCo4B7mL5IKQ1vXo/MOOvq1I1d8ar9X6Ttu5KF4fZgiA==",
  3: "NQHlu1/wVO5EmkwQymF810qqY2xG1k2obcas4Z9mCsPEIFl9pRIjFxbJ7ybMHbBckT5Ton85E0FOeHezbh/mjlEYpmpnlXOS8dgrqeq2KfxImTh1YK9y0PeMNhzA1OQzSY9brYOJq/l2QnE/hwOeZIhPixVSKIUlDb5vLcH6RWKxkIEMuP0bDwIqQ71AJJaEaMJL7A6YtyIwoRT+L5v4aZzodN/0+3nOGsfblFjgxSfPzVDjNFeNl5P26+kEC/8AHgdrpAbt3hHz3HrRN1Y6e+JHgF7ncFWnoF0y3THL1S71WgWGCa6KtSzTCCG58n68nTyj2T3Sshk7utqCtMi/ZQ==",
};
const keys: Record<number, string> = {
  1: "0Ec58JOY3uBzJK9m3zqIOpdlF7UFiax9DmA=",
  2: "AAdjb1iPY8CiDmq9H34tKTBF8a3oDQ==",
  3: "DELOJgPsVaCcblDtTGMdHzM=",
};

const bytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const stages = [1, 2, 3].map((i) => ({ table: bytes(tables[i]), key: bytes(keys[i]), iv: i === 1 ? 0x5a : i === 2 ? 0x35 : 0xba }));

function encryptStage(data: Uint8Array, table: Uint8Array, key: Uint8Array, iv: number): Uint8Array {
  const out = new Uint8Array(data.length);
  let prev = iv & 0xff;
  for (let i = 0; i < data.length; i++) {
    const idx = (data[i] ^ key[i % key.length] ^ prev) & 0xff;
    prev = table[idx] & 0xff;
    out[i] = prev;
  }
  return out;
}

function base64url(data: Uint8Array): string {
  let s = "";
  for (const b of data) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** The `vrf` token for one path+query. */
function sign(path: string): string {
  let working: Uint8Array = new TextEncoder().encode(path);
  for (const stage of stages) working = encryptStage(working, stage.table, stage.key, stage.iv);
  return base64url(working);
}

/**
 * A signed API URL. The signature covers the path (without `/api`) and the pairs sorted by
 * name, with `x[]` keys written as `x[0]`, `x[1]`…; the request itself keeps the pairs in their
 * original order and appends `vrf`.
 */
function signedUrl(path: string, params: [string, string][] = []): string {
  const pairs = params.map(([k, v]) => [k, v] as [string, string]);
  const sorted = [...pairs].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  let covered = path.replace(/^\/api/, "");
  if (sorted.length) {
    let lastKey = "";
    let index = 0;
    covered +=
      "?" +
      sorted
        .map(([key, value]) => {
          let name = key;
          if (key.endsWith("[]")) {
            if (lastKey !== key) index = 0;
            lastKey = key;
            name = key.replace("[]", `[${index++}]`);
          }
          return `${name}=${value}`;
        })
        .join("&");
  }
  const url = new URL(BASE + path);
  for (const [k, v] of pairs) url.searchParams.append(k, v);
  url.searchParams.set("vrf", sign(covered));
  return url.toString();
}

async function getJson<T>(url: string): Promise<T | null> {
  // The home relay (the owner's own connection) answers MangaFire for everything; the Render
  // relay is the fallback, and a direct fetch is what local development uses.
  let text: string | null = null;
  if (homeRelayConfigured()) {
    const res = await homeRelayed(url, 25_000);
    text = res.ok ? await res.text().catch(() => null) : null;
  }
  if (!text && relayConfigured()) text = await relayedText(url, REFERER, 15_000);
  if (!text && !homeRelayConfigured() && !relayConfigured()) {
    text = await fetch(url, { headers: { "User-Agent": UA, Referer: REFERER }, cache: "no-store", signal: AbortSignal.timeout(12_000) })
      .then((r) => (r.ok ? r.text() : null))
      .catch(() => null);
  }
  if (!text) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

type SearchItem = { hid: string; title: string; year?: number | null; type?: string | null };
type ChapterItem = { id: number; number: string; name?: string | null; type?: string | null; createdAt?: number | string | null };

/** The MangaFire title whose name exactly matches this AniList manga, or null. */
async function findManga(title: MediaTitle): Promise<string | null> {
  const names = [title.english, title.romaji, title.native].filter((t): t is string => !!t);
  const wanted = new Set(names.map(norm));
  for (const name of names.slice(0, 3)) {
    const url = signedUrl("/api/titles", [
      ["keyword", name],
      ["content_rating[]", "safe"],
      ["content_rating[]", "suggestive"],
      ["order[relevance]", "desc"],
      ["page", "1"],
      ["limit", "30"],
    ]);
    const data = await getJson<{ items?: SearchItem[] }>(url);
    const hit = data?.items?.find((i) => wanted.has(norm(i.title)));
    if (hit) return hit.hid;
  }
  return null;
}

/** One language's chapters, oldest first, one page at a time. */
async function chaptersOf(hid: string): Promise<ChapterItem[]> {
  const out: ChapterItem[] = [];
  let lastPage = 1;
  for (let page = 1; page <= Math.min(lastPage, MAX_PAGES); page++) {
    const url = signedUrl(`/api/titles/${encodeURIComponent(hid)}/chapters`, [
      ["language", "en"],
      ["sort", "number"],
      ["order", "asc"],
      ["page", String(page)],
      ["limit", String(PAGE_SIZE)],
    ]);
    const data = await getJson<{ items?: ChapterItem[]; meta?: { lastPage?: number } }>(url);
    if (!data?.items?.length) break;
    out.push(...data.items);
    lastPage = Number(data.meta?.lastPage) || page;
  }
  return out;
}

const when = (v: ChapterItem["createdAt"]): string | null => {
  const sec = Number(v);
  return Number.isFinite(sec) && sec > 0 ? new Date(sec * 1000).toISOString() : null;
};

/** Chapters MangaFire has for an AniList manga, oldest first. One chapter per number. */
export async function getChapters(title: MediaTitle): Promise<Chapter[]> {
  const hid = await findManga(title);
  return hid ? titleChapters(hid) : [];
}

/** The chapters of one MangaFire title (its `hid`), oldest first, one per number. */
export async function titleChapters(hid: string): Promise<Chapter[]> {
  if (!HID.test(hid)) return [];
  const items = await chaptersOf(hid);
  // MangaFire lists an official and an unofficial upload of some chapters: keep one per number,
  // preferring the official release, else the newest upload.
  const byNumber = new Map<string, ChapterItem>();
  for (const item of items) {
    const number = String(item.number ?? "").trim();
    if (!number) continue;
    const old = byNumber.get(number);
    if (!old) {
      byNumber.set(number, item);
      continue;
    }
    const better =
      (item.type === "official" && old.type !== "official") ||
      (item.type === old.type && Number(item.createdAt ?? 0) > Number(old.createdAt ?? 0));
    if (better) byNumber.set(number, item);
  }
  return [...byNumber.values()]
    .sort((a, b) => parseFloat(String(a.number)) - parseFloat(String(b.number)))
    .map((item) => ({
      id: `mf-${item.id}`,
      number: String(item.number),
      title: item.name?.trim() || null,
      pages: 0,
      group: item.type ? (item.type === "official" ? "Official" : "Scanlation") : null,
      publishedAt: when(item.createdAt),
    }));
}

/** A title's id on MangaFire ("dkw", "7k33j"). */
const HID = /^[a-z0-9]{1,12}$/i;

type ListItem = SearchItem & {
  poster?: { medium?: string; large?: string } | null;
  latestChapter?: number | string | null;
  chapterUpdatedAt?: string | null;
  status?: string | null;
};

/** "49s ago", "15m ago", "4d ago", "5mos ago", "4yrs ago" → an ISO time. */
function ago(text: string | null | undefined): string | null {
  const m = String(text ?? "").match(/^(\d+)\s*(s|m|h|d|w|mos?|y)/i);
  if (!m) return null;
  const unit = m[2].toLowerCase();
  const secs = { s: 1, m: 60, h: 3600, d: 86400, w: 604800, mo: 2592000, mos: 2592000, y: 31536000 }[unit] ?? 0;
  return secs ? new Date(Date.now() - Number(m[1]) * secs * 1000).toISOString() : null;
}

const posterOf = (i: ListItem) => cover(i.poster?.medium ?? i.poster?.large);
const SAFE: [string, string][] = [
  ["content_rating[]", "safe"],
  ["content_rating[]", "suggestive"],
];

/**
 * The titles MangaFire updated most recently (its library is ~86,000 titles), each with the
 * chapter number it's up to; matched to AniList by matchLatest.
 */
export async function getLatestItems(limit = 60): Promise<LatestItem[]> {
  const data = await getJson<{ items?: ListItem[] }>(
    signedUrl("/api/titles", [...SAFE, ["order[chapter_updated_at]", "desc"], ["page", "1"], ["limit", String(limit)]]),
  );
  const out: LatestItem[] = [];
  for (const i of data?.items ?? []) {
    const number = String(i.latestChapter ?? "");
    const at = ago(i.chapterUpdatedAt);
    // A title listed with no chapter yet, or an update older than a month, isn't "latest".
    if (!i.hid || !i.title || !at || !Number(number) || Date.now() - Date.parse(at) > 30 * 86400_000) continue;
    out.push({
      names: [i.title],
      chapterId: `mft-${i.hid}-${number}`,
      number,
      at,
      cover: posterOf(i),
      key: `mf-${i.hid}`,
      type: i.type === "manhwa" ? "Manhwa" : i.type === "manhua" ? "Manhua" : "Manga",
    });
  }
  return out;
}

/** MangaFire search results: id (`hid`), title, cover and type. */
export async function searchTitles(q: string): Promise<{ id: string; title: string; cover: string | null; type: string | null; year: number | null }[]> {
  const data = await getJson<{ items?: ListItem[] }>(
    signedUrl("/api/titles", [["keyword", q], ...SAFE, ["order[relevance]", "desc"], ["page", "1"], ["limit", "12"]]),
  );
  return (data?.items ?? []).map((i) => ({ id: i.hid, title: i.title, cover: posterOf(i), type: i.type ?? null, year: i.year ?? null }));
}

/** One MangaFire title's details, with the AniList / MangaUpdates / MangaDex ids it links. */
export async function getTitle(hid: string): Promise<{
  title: string;
  altNames: string[];
  cover: string | null;
  description: string | null;
  genres: string[];
  status: string | null;
  year: number | null;
  type: string | null;
  anilistId: number | null;
  adult: boolean;
  malId: string | null;
  mangaupdates: string | null;
  mangadex: string | null;
  mangabaka: string | null;
} | null> {
  if (!HID.test(hid)) return null;
  type Detail = ListItem & {
    synopsisHtml?: string | null;
    altTitles?: string[];
    contentRating?: string | null;
    anilistId?: string | number | null;
    malId?: string | number | null;
    links?: Record<string, string | undefined>;
    genres?: { title: string }[];
    themes?: { title: string }[];
  };
  const d = (await getJson<{ data?: Detail }>(signedUrl(`/api/titles/${encodeURIComponent(hid)}`)))?.data;
  if (!d?.title) return null;
  const link = (key: string, re: RegExp) => d.links?.[key]?.match(re)?.[1] ?? null;
  return {
    title: d.title,
    altNames: (d.altTitles ?? []).filter((n) => /^[\x20-\x7E]+$/.test(n)).slice(0, 8),
    cover: cover(d.poster?.large ?? d.poster?.medium),
    description: d.synopsisHtml ? decode(d.synopsisHtml.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim() || null : null,
    genres: [...(d.genres ?? []), ...(d.themes ?? [])].map((g) => g.title).filter((g) => g !== "Mature").slice(0, 10),
    status: d.status || null,
    year: d.year ?? null,
    type: d.type ?? null,
    anilistId: Number(d.anilistId) || null,
    adult: /erotica|pornographic/i.test(d.contentRating ?? ""),
    malId: d.malId ? String(d.malId) : null,
    mangaupdates: link("mu", /series\/([a-z0-9]+)/i),
    mangadex: link("md", /title\/([0-9a-f-]{36})/i),
    mangabaka: link("mb", /mangabaka\.org\/(\d+)/),
  };
}

/** The page images of one chapter. */
export async function getChapterPages(chapterId: string): Promise<{ pages: string[]; number: string } | null> {
  const m = chapterId.match(CHAPTER_ID);
  if (!m) return null;
  const data = await getJson<{ data?: { pages?: { url?: string }[]; number?: string } }>(
    signedUrl(`/api/chapters/${m[1]}`),
  );
  const pages = (data?.data?.pages ?? []).map((p) => p?.url).filter((u): u is string => !!u && isImageUrl(u));
  if (!pages.length) return null;
  return { pages, number: String(data?.data?.number ?? "") };
}

/** True for a MangaFire image (page scans on mfcdn*.xyz, covers on s.mfcdn.nl). */
export function isImageUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && /(^|\.)(?:mfcdn\d*\.(?:xyz|nl|com|net)|mangafire\.to)$/i.test(u.hostname);
  } catch {
    return false;
  }
}

/** A cover URL as the site shows it: through this site's image route, which has the relay fetch it (browsers and the Worker are refused by its CDN). */
export const cover = (u: string | null | undefined) => (u && isImageUrl(u) ? `/api/manga/image?u=${encodeURIComponent(u)}` : null);
