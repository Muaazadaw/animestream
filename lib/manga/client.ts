"use client";

// Browser side of manga: the chapter list for a manga (shared by the detail
// page and the reader, fetched once per visit) and the reader's settings.

import { useEffect, useMemo, useState } from "react";
import { savedChapter } from "../saved";
import type { MediaId } from "../state";
import { usePrefs } from "../use-prefs";
import { findStrips, PAGE_HEIGHT, STRIP_HEIGHT } from "./cut";
import type { Chapter } from "./mangadex";
import { ACTIVE_SOURCES, bySpeed, joinAnswers, mergeChapters, sourceOf, type MangaSourceId, type SourceChapters } from "./sources";

export type { Chapter };

/** A source's chapters, and whether the slower sources had answered yet. */
type ChapterAnswer = { sources: SourceChapters; partial?: boolean };

const fast = new Map<MediaId, Promise<ChapterAnswer>>();
const full = new Map<MediaId, Promise<ChapterAnswer>>();

function request(id: MediaId, wait = false): Promise<ChapterAnswer> {
  const cache = wait ? full : fast;
  let p = cache.get(id);
  if (!p) {
    p = fetch(`/api/manga/chapters?id=${encodeURIComponent(id)}${wait ? "&full=1" : ""}`)
      .then((r) => (r.ok ? (r.json() as Promise<ChapterAnswer>) : { sources: {}, partial: false }))
      .then((d) => ({ sources: d.sources ?? {}, partial: d.partial }));
    p.catch(() => cache.delete(id));
    cache.set(id, p);
  }
  return p;
}

// The last complete list is kept in the browser for a day, so a manga's chapters are on screen
// before the network answers (they are then replaced by the fresh ones).
const STORE = "as:manga-chapters:";
const STORE_FOR_MS = 86400_000;

function stored(id: MediaId): { sources: SourceChapters; complete: boolean } | null {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE + id) ?? "null") as
      | { at: number; sources: SourceChapters; complete?: boolean }
      | null;
    if (!saved?.sources || Date.now() - saved.at > STORE_FOR_MS) return null;
    return { sources: saved.sources, complete: !!saved.complete };
  } catch {
    return null;
  }
}

function store(id: MediaId, sources: SourceChapters, complete: boolean) {
  const value = JSON.stringify({ at: Date.now(), sources, complete });
  const key = STORE + id;
  try {
    localStorage.setItem(key, value);
    return;
  } catch {
    /* out of room: drop the oldest other lists below, then try once more */
  }
  try {
    const others: { key: string; at: number }[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k?.startsWith(STORE) || k === key) continue;
      let at = 0;
      try {
        at = (JSON.parse(localStorage.getItem(k) ?? "null")?.at as number) ?? 0;
      } catch {
        /* unreadable entry: treat it as the oldest */
      }
      others.push({ key: k, at });
    }
    const drop = Math.max(3, Math.ceil(others.length / 2));
    others
      .sort((a, b) => a.at - b.at)
      .slice(0, drop)
      .forEach((e) => localStorage.removeItem(e.key));
    localStorage.setItem(key, value);
  } catch {
    /* still no room (or storage unavailable): the list simply isn't kept */
  }
}

/**
 * Chapters Mayoi can show for a manga, oldest first (all sources merged, the preferred one
 * first), and each source's own list. `null` while loading.
 *
 * The quick sources paint the list first; the slow ones arrive a moment later and are folded in
 * without a reload. The last complete answer is shown straight away on a return visit.
 * `null` asks for nothing (the reader, when it only has what's saved on the device).
 */
export function useChapters(id: MediaId | null) {
  const [sources, setSources] = useState<SourceChapters | null>(null);
  const [error, setError] = useState(false);
  const [complete, setComplete] = useState(false);
  const prefs = usePrefs();
  const preferredKey = [prefs?.mangaSource ?? "", ...(prefs?.mangaSourceMore ?? [])].join(",");
  useEffect(() => {
    if (id === null) return;
    let live = true;
    setError(false);
    let seen: SourceChapters | null = null;
    const saved = stored(id);
    if (saved) {
      seen = saved.sources;
      setSources(saved.sources);
      setComplete(saved.complete);
    } else {
      // A different manga (client-side navigation): don't show the last one's chapters meanwhile.
      setSources(null);
      setComplete(false);
    }

    (async () => {
      const take = (answer: ChapterAnswer) => {
        seen = joinAnswers(seen, answer.sources);
        if (live) setSources(seen);
      };
      try {
        const first = await request(id);
        if (!live) return;
        take(first);
        // Always ask once more. The slow sources have usually finished by now (they kept loading in
        // the background), and the follow-up is also the pass that repairs a source which came back
        // short under another of the manga's names. Every source that already answered is cached, so
        // this costs little and the list on screen doesn't wait for it.
        const rest = await request(id, true);
        if (!live) return;
        take(rest);
        setComplete(!rest.partial);
        store(id, seen ?? rest.sources, !rest.partial);
      } catch {
        if (!live) return;
        setError(true);
        setSources((prev) => prev ?? {});
      }
    })();

    return () => {
      live = false;
    };
  }, [id]);
  const chapters = useMemo(() => (sources ? mergeChapters(sources, preferredKey.split(","), speeds()) : null), [sources, preferredKey]);
  return { chapters, sources, error, complete };
}

/** A chapter's page images, as the reader needs them. */
export type ChapterPages = {
  pages: string[];
  saver?: string[];
  number: string | null;
  group?: string | null;
  /** The strip a source cut off a page (by the page's address), and the whole page's width / height. */
  strips?: Record<string, { src: string; ratio: number }>;
  /** These pages with the strips joined, when finding them took longer than opening the chapter should wait. */
  later?: Promise<ChapterPages>;
};

/** MangaBuddy UK's pages, whole again: each cut-off strip goes with its page instead of being a page itself (see cut.ts). */
function joinCutPages(d: ChapterPages): Promise<ChapterPages> {
  const ratios = new Map<number, number>();
  const isStrip = (i: number) =>
    new Promise<boolean>((done) => {
      const img = new Image();
      let rescued = false;
      img.referrerPolicy = "no-referrer";
      img.onload = () => {
        ratios.set(i, img.naturalWidth / PAGE_HEIGHT);
        done(img.naturalHeight === STRIP_HEIGHT && img.naturalWidth > STRIP_HEIGHT * 4);
      };
      // Some networks refuse this site's image server: go through ours then, as ImageRescue does for the pages themselves.
      img.onerror = () => {
        if (rescued) return done(false);
        rescued = true;
        img.src = `/api/manga/image?u=${encodeURIComponent(d.pages[i])}`;
      };
      img.src = d.pages[i];
    });
  const joined = findStrips(d.pages.length, isStrip).then((found) => {
    const pages = d.pages.filter((_, i) => !found.has(i));
    const strips = Object.fromEntries([...found].map((i) => [d.pages[i - 1], { src: d.pages[i], ratio: ratios.get(i)! }]));
    return { ...d, pages, saver: pages, strips };
  });
  return Promise.race([joined, new Promise<ChapterPages>((r) => setTimeout(r, 1500, { ...d, later: joined }))]);
}

// Page lists by chapter id, so a chapter fetched ahead of time opens straight away.
// MangaDex image links expire after ~15 minutes, so entries are kept for 10.
const pages = new Map<string, { at: number; data: Promise<ChapterPages> }>();

export async function fetchPages(chapterId: string): Promise<ChapterPages> {
  // Saved on this device: from there, with or without internet.
  const saved = await savedChapter(chapterId);
  return saved ? { pages: saved.pages!, strips: saved.strips, number: saved.number, group: saved.group } : askPages(chapterId);
}

function askPages(chapterId: string): Promise<ChapterPages> {
  const hit = pages.get(chapterId);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.data;
  const data = fetch(`/api/manga/pages?chapter=${encodeURIComponent(chapterId)}`).then((r) =>
    r.ok ? (r.json() as Promise<ChapterPages>) : Promise.reject(new Error(String(r.status))),
  ).then((d) => (sourceOf(chapterId) === "mangabuddy1" ? joinCutPages(d) : d));
  data.catch(() => pages.delete(chapterId));
  pages.set(chapterId, { at: Date.now(), data });
  return data;
}

/** Start loading a chapter's page list now, without its pictures (the chapter the reader will
 * most likely open next, from the Continue button). */
export function warmPages(chapterId: string) {
  fetchPages(chapterId).catch(() => {});
}

/** Start loading a chapter's pages now (hovering or focusing it in the chapter list), plus the
 * first pictures, so pressing it opens with the first page already there. */
export function prefetchPages(chapterId: string) {
  fetchPages(chapterId)
    .then((p) => {
      for (const src of p.pages.slice(0, 3)) {
        const img = new Image();
        img.decoding = "async";
        img.src = src;
      }
    })
    .catch(() => {});
}

/**
 * A chapter list in the order picked: by number, highest ("desc") or lowest ("asc") first, or
 * newest upload first ("date"; chapters with no date go last, highest number first).
 */
export function sortChapters(chapters: Chapter[], sort: "desc" | "asc" | "date"): Chapter[] {
  const num = (c: Chapter) => {
    const n = parseFloat(c.number);
    // A chapter with no number goes last whichever way it's sorted.
    return Number.isFinite(n) ? n : sort === "asc" ? Infinity : -Infinity;
  };
  const when = (c: Chapter) => (c.publishedAt ? Date.parse(c.publishedAt) || 0 : 0);
  return [...chapters].sort((a, b) =>
    sort === "asc" ? num(a) - num(b) : sort === "desc" ? num(b) - num(a) : when(b) - when(a) || num(b) - num(a),
  );
}

// How long each source took to show a chapter's first page, in ms (a running average).
const SPEED_KEY = "as:manga-speed";

function speeds(): Partial<Record<MangaSourceId, number>> {
  try {
    return JSON.parse(localStorage.getItem(SPEED_KEY) ?? "{}");
  } catch {
    return {};
  }
}

export function recordSourceSpeed(source: MangaSourceId, ms: number) {
  const all = speeds();
  all[source] = all[source] ? Math.round(all[source]! * 0.7 + ms * 0.3) : Math.round(ms);
  try {
    localStorage.setItem(SPEED_KEY, JSON.stringify(all));
  } catch {
    /* storage unavailable */
  }
}

/** Other sources' uploads of a chapter number, best first (see bySpeed). */
export function alternatives(sources: SourceChapters, number: string, skip: Set<string>): Chapter[] {
  const order = bySpeed(speeds());
  const n = parseFloat(number);
  return ACTIVE_SOURCES.map((s) => ({ s: s.id, c: sources[s.id]?.find((c) => parseFloat(c.number) === n) }))
    .filter((x): x is { s: MangaSourceId; c: Chapter } => !!x.c && !skip.has(x.c.id))
    .sort((a, b) => order(a.s, b.s))
    .map((x) => x.c);
}

export type ReaderPrefs = {
  /** One page, two pages side by side, or a long strip (webtoon). */
  mode: "single" | "double" | "vertical";
  /** The layout picked for each kind of comic; unset ones use the default (strip for manhwa / manhua, single for manga). */
  modes?: Partial<Record<"manga" | "webtoon", "single" | "double" | "vertical">>;
  /** Space between pages, in pixels. */
  margin: number;
  /** ↑ ↓ and Space: jump or glide. */
  keyScroll: "fast" | "smooth";
  /** How far ↑ ↓ and Space move, as % of the screen height. */
  scrollAmount: number;
  /** Where the page progress bar sits. */
  progressBar: "left" | "top" | "right" | "bottom" | "none";
  fitWidth: boolean;
  fitHeight: boolean;
  /** Let small images grow to fill the width / height. */
  stretch: boolean;
  /** With fit width: no wider than 1000px. */
  limitWidth: boolean;
  /** With fit height: leave room for the controls. */
  limitHeight: boolean;
  grayscale: boolean;
  /** Darken the pages, 0–80 (%). */
  dim: number;
  /** Page size, 50–300 (%); over 100 the pages can be scrolled sideways. */
  zoom: number;
  /** Smaller, compressed images where the source has them. */
  saver: boolean;
  /** One page / two page modes: drag a page sideways with the mouse to turn it. */
  mouseSwipe: boolean;
};

const PREFS_KEY = "as:reader";
export const DEFAULT_READER_PREFS: ReaderPrefs = {
  mode: "vertical",
  margin: 0,
  keyScroll: "smooth",
  scrollAmount: 50,
  progressBar: "left",
  fitWidth: false,
  fitHeight: false,
  stretch: false,
  limitWidth: false,
  limitHeight: false,
  grayscale: false,
  dim: 0,
  zoom: 100,
  saver: false,
  mouseSwipe: true,
};

export function getReaderPrefs(): ReaderPrefs {
  try {
    const saved = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}");
    // Low-memory phones start with smaller page images (until changed in settings).
    if (saved.saver === undefined && document.documentElement.dataset.perf === "low") saved.saver = true;
    // Older settings: "paged" mode, "fit: width" and a gap toggle.
    if (saved.mode === "paged") saved.mode = "single";
    if (saved.fit === "width") saved.fitWidth = true;
    if (saved.gap === true && saved.margin === undefined) saved.margin = 10;
    return { ...DEFAULT_READER_PREFS, ...saved };
  } catch {
    return DEFAULT_READER_PREFS;
  }
}

export function saveReaderPrefs(p: ReaderPrefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(p));
  } catch {
    /* storage unavailable */
  }
}
