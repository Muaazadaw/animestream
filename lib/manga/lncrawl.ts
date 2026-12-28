// Light novels from lightnovel-crawler's sources, through the novels service (novels-service/, its own
// server: lncrawl is GPL-3.0, so it stays a separate program the site talks to). Server only.
//
// A novel is known by "ln-" + its page address in base64url; a chapter by "ln-" + the chapter's address.

import type { MediaTitle } from "../anilist";
import { cached } from "../cache";
import type { Chapter } from "./mangadex";

const BASE = (process.env.NOVELS_URL ?? "").trim().replace(/\/$/, "");
const KEY = process.env.NOVELS_KEY ?? "";

/** A chapter id of a novel from here, e.g. "ln-aHR0cHM6Ly8…" (the novel itself comes from the page's address). */
export const CHAPTER_ID = /^ln-[A-Za-z0-9_-]{8,600}$/;

export const configured = () => !!BASE;

/** The "ln-…" key of a novel page address (what the novels service is asked about). */
export const keyOfUrl = (url: string) => `ln-${enc(url)}`;

const enc = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const dec = (s: string) => {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return new TextDecoder().decode(Uint8Array.from(b, (c) => c.charCodeAt(0)));
};

/** The novel's page address behind a key ("ln-…"), or null. */
export function urlOfKey(idOrKey: string): string | null {
  try {
    const url = dec(idOrKey.replace(/^ln-/, ""));
    return /^https:\/\/[^\s]+$/.test(url) ? url : null;
  } catch {
    return null;
  }
}

async function call<T>(path: string, body: unknown, timeoutMs: number): Promise<T | null> {
  if (!BASE) return null;
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(KEY ? { "x-proxy-key": KEY } : {}) },
    body: JSON.stringify(body),
    next: { revalidate: 600 },
    signal: AbortSignal.timeout(timeoutMs),
  }).catch(() => null);
  return res?.ok ? ((await res.json().catch(() => null)) as T | null) : null;
}

export type Hit = { key: string; title: string; info: string; source: string };

export async function searchTitles(q: string): Promise<Hit[]> {
  const data = await call<{ results: { title: string; url: string; info: string; source: string }[] }>("/search", { query: q, limit: 20 }, 14_000);
  return (data?.results ?? []).map((r) => ({ key: `ln-${enc(r.url)}`, title: r.title, info: r.info, source: r.source }));
}

type NovelData = { title: string; cover: string | null; author: string | null; synopsis: string | null; tags: string[]; chapters: { id: number; title: string; url: string }[] };

const novelOf = (key: string) => {
  const url = urlOfKey(key);
  return url ? call<NovelData>("/novel", { url }, 25_000) : Promise.resolve(null);
};

export async function getTitle(key: string) {
  const n = await novelOf(key);
  const url = urlOfKey(key);
  return n && url ? { ...n, source: new URL(url).hostname.replace(/^www\./, "") } : null;
}

/** The novel's chapters, oldest first. */
export async function chapterList(key: string): Promise<Chapter[]> {
  const n = await novelOf(key);
  const url = urlOfKey(key);
  if (!n || !url) return [];
  const group = new URL(url).hostname.replace(/^www\./, "");
  return n.chapters.map((c, i) => ({ id: `ln-${enc(c.url)}`, number: String(i + 1), title: c.title || null, pages: 0, group, publishedAt: null }));
}

/** A chapter's text: its title and paragraphs. `novelKey` is the novel's "ln-…" key. */
export async function getChapter(novelKey: string, chapterId: string): Promise<{ title: string | null; paragraphs: string[] } | null> {
  const novel = urlOfKey(novelKey);
  const url = urlOfKey(chapterId);
  if (!novel || !url) return null;
  const data = await call<{ title: string | null; paragraphs: string[] }>("/chapter", { url, novel }, 25_000);
  return data?.paragraphs?.length ? data : null;
}

const plain = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** The service's key for the novel an AniList novel is (same title, English or romaji), or null. */
export async function keyForTitle(title: MediaTitle): Promise<string | null> {
  const names = [title.english, title.romaji, title.native].filter((n): n is string => !!n);
  // "Masamune-kun's Revenge" and "Masamune-kun no Revenge" are one book: compare without "'s"/"no", and
  // ignore a "(Light Novel)" or "Vol. 1" tail on the source's side.
  const loose = (s: string) =>
    plain(s.replace(/\((?:light\s*)?novel\)|\bvol(?:ume)?\.?\s*\d+.*$/gi, "").replace(/['’]s\b/g, "").replace(/\bno\b/gi, ""));
  const wanted = new Set(names.map(loose).filter(Boolean));
  // Searched together: each search asks every source and is slow, so one after another ran out of time.
  const found = await Promise.all(names.slice(0, 2).map((q) => searchTitles(q).catch(() => [] as Hit[])));
  return found.flat().find((h) => wanted.has(loose(h.title)))?.key ?? null;
}

/** The same, looked up once a day (and a miss again after 10 minutes). `id`: the novel's AniList id or its key here. */
export function novelKey(id: number | string, title: MediaTitle): Promise<string | null> {
  return cached(`manga:lnkey:${id}`, { fresh: 86400, keep: 7 * 86400, freshFor: (k) => (k ? 86400 : 600), persist: (k) => !!k }, () => keyForTitle(title));
}
