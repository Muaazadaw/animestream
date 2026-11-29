// Chapters and pages from MangaFire (https://mangafire.to), ported from dip-land's Seanime
// extension. Its JSON API wants every request signed with a "vrf" parameter (the request path
// run through three byte-table rounds, below); a change on their side breaks that, and the
// source then just adds no chapters. Titles carry their AniList id, so a match is exact. Page
// images refuse any Referer but mangafire.to's, so they go through /api/manga/image. Server only.

import type { MediaTitle } from "../anilist";
import type { Chapter } from "./mangadex";

const BASE = "https://mangafire.to";
const HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
  Accept: "application/json",
  Referer: `${BASE}/`,
};
export const REFERER = `${BASE}/`;

/** Our chapter ids look like "mf-7422102": MangaFire's chapter id with a prefix. */
export const CHAPTER_ID = /^mf-(\d{1,12})$/;

// The signing rounds: [substitution table, key, starting byte], from the site's own script.
const ROUNDS: [Buffer, Buffer, number][] = (
  [
    [
      "yINlmUNho8VYJT+ibTIP+9ESiULpVEtMOoD6U6lRE0R/xwXo/Xp9NrUgC4cw/Lmo33vUyjUE40kUoEWIr/fxfNNcq2s79ShQ5NhNrFnJ4hXPwOu/SuXzIbuTQKGFvfm08E9jvCfqAtoDqvQq3dVWPQFmJjgvkISBeXY3BgANR+yVnjGbcxZ47d6kLNfZPIayTq3/YGySb1KuVZodWp/WGNAO5pfMcpaK53Hhs0allBszaMaxuouOwdxbwgxIw6YunSsXjI05Yi0j9j4eHKfSXR8Ifo/Od+8iamRfCXTyvm7NGRGYdcQ0ywcK/u6RXhrbcCm4t2eCtrDgQVecJGkQ+A==",
      "0Ec58JOY3uBzJK9m3zqIOpdlF7UFiax9DmA=",
      0x5a,
    ],
    [
      "IUFltCxD3Oc2cwCgkJffthaOg9cgPUb0LgW6H/VtfcF0kc5F25t+aWj6JH9VOhOaY0rAFdUxlDnl5BLNvwEJvQtP5qcw7vdb/K+chnbwnspSHT8mz5lqwz41TezG0hkO06FTjJZhsyNuFLDpD2ZZxQj/QIRcF90zpmQ7Byu483WsQqUE0C342HL+JXngRB6fRzxRyVTaKu83h7UYTJ0QMt6ixFh6S3F8gqkKwrGTL3jHNBsD45UnifK8+RGtishQV2K3rujLKEkiZxpr2dYcudFW4oFsDKhad3CLBvuyTqsCo4B7mL5IKQ1vXo/MOOvq1I1d8ar9X6Ttu5KF4fZgiA==",
      "AAdjb1iPY8CiDmq9H34tKTBF8a3oDQ==",
      0x35,
    ],
    [
      "NQHlu1/wVO5EmkwQymF810qqY2xG1k2obcas4Z9mCsPEIFl9pRIjFxbJ7ybMHbBckT5Ton85E0FOeHezbh/mjlEYpmpnlXOS8dgrqeq2KfxImTh1YK9y0PeMNhzA1OQzSY9brYOJq/l2QnE/hwOeZIhPixVSKIUlDb5vLcH6RWKxkIEMuP0bDwIqQ71AJJaEaMJL7A6YtyIwoRT+L5v4aZzodN/0+3nOGsfblFjgxSfPzVDjNFeNl5P26+kEC/8AHgdrpAbt3hHz3HrRN1Y6e+JHgF7ncFWnoF0y3THL1S71WgWGCa6KtSzTCCG58n68nTyj2T3Sshk7utqCtMi/ZQ==",
      "DELOJgPsVaCcblDtTGMdHzM=",
      0xba,
    ],
  ] as const
).map(([table, key, start]) => [Buffer.from(table, "base64"), Buffer.from(key, "base64"), start]);

function sign(path: string): string {
  let data = Buffer.from(path, "utf8");
  for (const [table, key, start] of ROUNDS) {
    const out = Buffer.alloc(data.length);
    let prev = start;
    for (let i = 0; i < data.length; i++) out[i] = prev = table[(data[i] ^ key[i % key.length] ^ prev) & 0xff];
    data = out;
  }
  return data.toString("base64url");
}

/** GET an API path ("/titles?…") with its vrf: the path and sorted query (array keys numbered) signed. */
async function api<T>(path: string, params: [string, string][], revalidate: number): Promise<T | null> {
  const sorted = [...params].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const counts = new Map<string, number>();
  const signed = sorted
    .map(([k, v]) => {
      if (!k.endsWith("[]")) return `${k}=${v}`;
      const i = counts.get(k) ?? 0;
      counts.set(k, i + 1);
      return `${k.slice(0, -2)}[${i}]=${v}`;
    })
    .join("&");
  const url = new URL(`${BASE}/api${path}`);
  for (const [k, v] of sorted) url.searchParams.append(k, v);
  url.searchParams.append("vrf", sign(signed ? `${path}?${signed}` : path));
  const res = await fetch(url, { headers: HEADERS, next: { revalidate } }).catch(() => null);
  return res?.ok ? ((await res.json().catch(() => null)) as T | null) : null;
}

type Title = { hid: string; title: string; anilistId?: string | number | null };
type McChapter = { id: number; number: number | string; name?: string | null; type?: string; createdAt?: number };

/** The MangaFire title id ("0w5k") for an AniList manga: a search hit whose AniList id is this one. */
async function findTitle(anilistId: number, title: MediaTitle): Promise<string | null> {
  const tried = new Set<string>();
  for (const q of [title.english, title.romaji].filter(Boolean) as string[]) {
    const res = await api<{ items?: Title[] }>(
      "/titles",
      // Same ratings as the MangaDex source (ecchi manhwa are often rated erotica); not pornographic.
      [
        ["keyword", q],
        ["content_rating[]", "safe"],
        ["content_rating[]", "suggestive"],
        ["content_rating[]", "erotica"],
        ["order[relevance]", "desc"],
        ["page", "1"],
        ["limit", "10"],
      ],
      86400,
    );
    for (const hit of (res?.items ?? []).slice(0, 4)) {
      if (!/^\w{1,16}$/.test(hit.hid) || tried.has(hit.hid)) continue;
      tried.add(hit.hid);
      const detail = await api<{ data?: Title }>(`/titles/${hit.hid}`, [], 86400);
      if (Number(detail?.data?.anilistId) === anilistId) return hit.hid;
    }
  }
  return null;
}

/** English chapters MangaFire has for an AniList manga, oldest first (one per chapter number). */
export async function getChapters(anilistId: number, title: MediaTitle): Promise<Chapter[]> {
  const hid = await findTitle(anilistId, title);
  if (!hid) return [];
  const byNumber = new Map<string, Chapter>();
  for (let page = 1, last = 1; page <= Math.min(last, 10); page++) {
    const res = await api<{ items?: McChapter[]; meta?: { lastPage?: number } }>(
      `/titles/${hid}/chapters`,
      [["language", "en"], ["sort", "number"], ["order", "asc"], ["page", String(page)], ["limit", "200"]],
      600,
    );
    last = res?.meta?.lastPage ?? 1;
    for (const c of res?.items ?? []) {
      const number = String(c.number);
      if (!Number.isFinite(parseFloat(number))) continue;
      // Several translations of one chapter: keep the first, with a name from any of them.
      const name = c.name?.trim() && !c.name.startsWith("(1r0n)") ? c.name.trim() : null;
      const have = byNumber.get(number);
      if (have) {
        if (!have.title && name) have.title = name;
        continue;
      }
      byNumber.set(number, {
        id: `mf-${c.id}`,
        number,
        title: name,
        pages: 0,
        group: null,
        publishedAt: c.createdAt ? new Date(c.createdAt * 1000).toISOString() : null,
      });
    }
  }
  return [...byNumber.values()].sort((a, b) => parseFloat(a.number) - parseFloat(b.number));
}

/** True for a page image on MangaFire's image servers (k99.mfcdn3.xyz and the like). */
export function isImageUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && /^[\w-]+\.mfcdn\d*\.[a-z]{2,6}$/.test(u.hostname);
  } catch {
    return false;
  }
}

/** Page image URLs for a MangaFire chapter id. */
export async function getChapterPages(chapterId: string): Promise<{ pages: string[]; number: string } | null> {
  const m = chapterId.match(CHAPTER_ID);
  if (!m) return null;
  const res = await api<{ data?: { number?: number | string; pages?: { url?: string }[] } }>(`/chapters/${m[1]}`, [], 300);
  const pages = (res?.data?.pages ?? []).map((p) => p.url ?? "").filter(isImageUrl);
  return pages.length ? { pages, number: String(res?.data?.number ?? "") } : null;
}
