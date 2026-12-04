// Chapters and pages from MangaFire (https://mangafire.to), ported from Pal's Seanime
// extension. Its JSON API requires a per-request `vrf` signature (three byte-table stages,
// ported below) and refuses datacenter IPs, so blocked calls go through Jina Reader on
// AniFlow (/api/reader), which MangaFire still answers. Page images sit on a CDN that only
// answers MangaFire's own Referer from consumer networks (Vercel and Cloudflare Workers both get
// 403/502, Dec 2026), so no server can proxy them and no browser can send that Referer: its
// chapters are no longer listed (app/api/manga/chapters). Old chapter links still resolve, and
// the reader's source fallback takes over when the images don't load. Server only.

import type { MediaTitle } from "../anilist";
import type { Chapter } from "./mangadex";
import { norm } from "./text";
import { titleScore } from "../sources/util";

const BASE = "https://mangafire.to";
const API_BASE = (process.env.ANIFLOW_BASE_URL ?? "").replace(/\/+$/, "");
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
export const REFERER = `${BASE}/`;

/** Our chapter ids look like "mf-7547089": MangaFire's chapter id with a prefix. */
export const CHAPTER_ID = /^mf-(\d+)$/;

type MfChapter = { id: number; number: number; name?: string | null; language?: string | null; type?: string | null; createdAt?: number | null };
type MfHit = { hid: string; slug: string; title: string };

// --- The `vrf` signer -------------------------------------------------------------
// MangaFire signs every API call: the path and sorted query are run through three
// table-driven XOR stages, then base64url-encoded and sent as `vrf`.
type Stage = { table: Uint8Array; key: Uint8Array; iv: number };

const TABLES = [
  "yINlmUNho8VYJT+ibTIP+9ESiULpVEtMOoD6U6lRE0R/xwXo/Xp9NrUgC4cw/Lmo33vUyjUE40kUoEWIr/fxfNNcq2s79ShQ5NhNrFnJ4hXPwOu/SuXzIbuTQKGFvfm08E9jvCfqAtoDqvQq3dVWPQFmJjgvkISBeXY3BgANR+yVnjGbcxZ47d6kLNfZPIayTq3/YGySb1KuVZodWp/WGNAO5pfMcpaK53Hhs0allBszaMaxuouOwdxbwgxIw6YunSsXjI05Yi0j9j4eHKfSXR8Ifo/Od+8iamRfCXTyvm7NGRGYdcQ0ywcK/u6RXhrbcCm4t2eCtrDgQVecJGkQ+A==",
  "IUFltCxD3Oc2cwCgkJffthaOg9cgPUb0LgW6H/VtfcF0kc5F25t+aWj6JH9VOhOaY0rAFdUxlDnl5BLNvwEJvQtP5qcw7vdb/K+chnbwnspSHT8mz5lqwz41TezG0hkO06FTjJZhsyNuFLDpD2ZZxQj/QIRcF90zpmQ7Byu483WsQqUE0C342HL+JXngRB6fRzxRyVTaKu83h7UYTJ0QMt6ixFh6S3F8gqkKwrGTL3jHNBsD45UnifK8+RGtishQV2K3rujLKEkiZxpr2dYcudFW4oFsDKhad3CLBvuyTqsCo4B7mL5IKQ1vXo/MOOvq1I1d8ar9X6Ttu5KF4fZgiA==",
  "NQHlu1/wVO5EmkwQymF810qqY2xG1k2obcas4Z9mCsPEIFl9pRIjFxbJ7ybMHbBckT5Ton85E0FOeHezbh/mjlEYpmpnlXOS8dgrqeq2KfxImTh1YK9y0PeMNhzA1OQzSY9brYOJq/l2QnE/hwOeZIhPixVSKIUlDb5vLcH6RWKxkIEMuP0bDwIqQ71AJJaEaMJL7A6YtyIwoRT+L5v4aZzodN/0+3nOGsfblFjgxSfPzVDjNFeNl5P26+kEC/8AHgdrpAbt3hHz3HrRN1Y6e+JHgF7ncFWnoF0y3THL1S71WgWGCa6KtSzTCCG58n68nTyj2T3Sshk7utqCtMi/ZQ==",
];
const KEYS = ["0Ec58JOY3uBzJK9m3zqIOpdlF7UFiax9DmA=", "AAdjb1iPY8CiDmq9H34tKTBF8a3oDQ==", "DELOJgPsVaCcblDtTGMdHzM="];
const IVS = [0x5a, 0x35, 0xba];

const bytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const STAGES: Stage[] = TABLES.map((t, i) => ({ table: bytes(t), key: bytes(KEYS[i]), iv: IVS[i] }));

function encryptStage(data: Uint8Array, { table, key, iv }: Stage): Uint8Array {
  const out = new Uint8Array(data.length);
  let prev = iv & 0xff;
  for (let i = 0; i < data.length; i++) {
    const idx = (data[i] ^ key[i % key.length] ^ prev) & 0xff;
    prev = table[idx] & 0xff;
    out[i] = prev;
  }
  return out;
}

function sign(payload: string): string {
  let working: Uint8Array = new TextEncoder().encode(payload);
  for (const stage of STAGES) working = encryptStage(working, stage);
  return btoa(String.fromCharCode(...working)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** A MangaFire API URL with its `vrf` signature appended. */
function signed(input: string): string {
  const url = new URL(input);
  const pairs = [...url.searchParams].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  let payload = url.pathname.replace(/^\/api/, "");
  if (pairs.length) {
    let lastKey = "";
    let index = 0;
    payload +=
      "?" +
      pairs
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
  const out = new URL(url.origin + url.pathname);
  for (const [k, v] of pairs) out.searchParams.append(k, v);
  out.searchParams.append("vrf", sign(payload));
  return out.toString();
}

// --- API access -------------------------------------------------------------------

const HEADERS = { "User-Agent": UA, Accept: "application/json", Referer: REFERER };

/** The JSON inside a Jina Reader HTML response (it wraps the body in a `<pre>`). */
function jsonFromReader(html: string): unknown {
  const pre = html.match(/<pre[^>]*>([\s\S]*?)<\/pre>/i);
  let body = pre ? pre[1] : html;
  if (!pre) {
    const at = body.indexOf("Markdown Content:");
    if (at >= 0) body = body.slice(at + "Markdown Content:".length);
  }
  body = body
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .trim();
  if (!body.startsWith("{") && !body.startsWith("[")) return null;
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

/** GET a signed API URL. MangaFire blocks datacenter IPs, so blocked calls go through
 * Jina Reader on AniFlow (/api/reader), which its network still answers. */
async function api<T>(path: string, revalidate: number): Promise<T | null> {
  const url = signed(`${BASE}${path}`);
  const direct = await fetch(url, { headers: HEADERS, next: { revalidate }, signal: AbortSignal.timeout(8000) }).catch(() => null);
  if (direct?.ok) return (await direct.json().catch(() => null)) as T | null;
  if (!API_BASE) return null;

  const reader = `${API_BASE}/api/reader?url=${encodeURIComponent(url)}&ttl=${revalidate}`;
  const res = await fetch(reader, { next: { revalidate }, signal: AbortSignal.timeout(60000) }).catch(() => null);
  if (!res?.ok) return null;
  return jsonFromReader(await res.text().catch(() => "")) as T | null;
}

/** A CDN page URL. The CDN only answers MangaFire's own Referer from consumer networks, so
 * a browser can't hotlink it: the reader's existing source fallback takes over instead. */
function shot(url: string): string {
  return url;
}

/** The MangaFire title best matching an AniList manga, or null without a close title. */
async function findTitle(title: MediaTitle): Promise<MfHit | null> {
  const wanted = [title.english, title.romaji, title.native].filter((t): t is string => !!t);
  const seen = new Set<string>();
  let best: MfHit | null = null;
  let bestScore = 0;
  for (const q of [title.english, title.romaji].filter((t): t is string => !!t)) {
    const res = await api<{ items?: MfHit[] }>(`/api/titles?keyword=${encodeURIComponent(q).replace(/%20/g, "+")}&page=1&limit=20`, 86400);
    for (const hit of res?.items ?? []) {
      if (!hit?.hid || seen.has(hit.hid)) continue;
      seen.add(hit.hid);
      if (wanted.some((w) => norm(w) === norm(hit.title))) return hit;
      const score = titleScore(hit.title, wanted);
      if (score > bestScore) {
        best = hit;
        bestScore = score;
      }
    }
  }
  return bestScore >= 0.5 ? best : null;
}

/** English chapters MangaFire has for an AniList manga, oldest first (one per number). */
export async function getChapters(title: MediaTitle): Promise<Chapter[]> {
  const hit = await findTitle(title);
  return hit ? titleChapters(hit.hid) : [];
}

type MfChapterPage = { items?: MfChapter[]; meta?: { lastPage?: number; total?: number } };

/** A MangaFire title's English chapters, oldest first (one per number). */
export async function titleChapters(hid: string): Promise<Chapter[]> {
  if (!/^[a-z0-9]{2,12}$/i.test(hid)) return [];
  const byNumber = new Map<string, { c: MfChapter; number: string }>();
  for (let page = 1; page <= 10; page++) {
    const res = await api<MfChapterPage>(`/api/titles/${hid}/chapters?language=en&sort=number&order=asc&page=${page}&limit=200`, 600);
    const items = res?.items ?? [];
    for (const c of items) {
      if (!c?.id || c.number == null || !Number.isFinite(Number(c.number))) continue;
      const number = String(Number(c.number));
      const prev = byNumber.get(number);
      // Prefer the official upload when a number exists twice.
      if (!prev || (c.type === "official" && prev.c.type !== "official")) byNumber.set(number, { c, number });
    }
    if (items.length < 200 || (res?.meta?.lastPage && page >= res.meta.lastPage)) break;
  }
  return [...byNumber.values()]
    .map(({ c, number }) => ({
      id: `mf-${c.id}`,
      number,
      title: c.name?.trim() || null,
      pages: 0,
      group: c.type === "official" ? "MangaFire" : null,
      publishedAt: c.createdAt ? new Date(c.createdAt * 1000).toISOString() : null,
    }))
    .sort((a, b) => parseFloat(a.number) - parseFloat(b.number));
}

type MfPages = { data?: { pages?: { url?: string }[]; number?: number | string | null } };

/** Page image URLs (through AniFlow) for a chapter id. */
export async function getChapterPages(chapterId: string): Promise<{ pages: string[]; number: string } | null> {
  const m = chapterId.match(CHAPTER_ID);
  if (!m || !API_BASE) return null;
  const res = await api<MfPages>(`/api/chapters/${m[1]}`, 300);
  const pages = (res?.data?.pages ?? [])
    .map((p) => p?.url)
    .filter((u): u is string => !!u && isImageUrl(u))
    .map(shot);
  const number = res?.data?.number != null ? String(Number(res.data.number)) : "";
  return pages.length ? { pages, number } : null;
}

/** True for a page image on MangaFire's CDN ("pw6.mfcdn1.xyz/mf/…/p.jpg"). */
export function isImageUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && /(^|\.)mfcdn\d*\.(?:xyz|nl)$/i.test(u.hostname) && /\.(?:webp|jpe?g|png)$/i.test(u.pathname);
  } catch {
    return false;
  }
}
