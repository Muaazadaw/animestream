"use client";

// Notifications built from the viewer's library plus fresh AniList data.
// "New" (the `aired` list): new episodes of shows they watch or plan to, new seasons
// (announced or airing) of shows they've watched or planned, new chapters of manga they're
// reading, and last month's Wrapped. A show they're watching also gets a heads-up when its next
// episode is under a day away, so it notifies twice: "airs soon", then "EP n" once it's out.
// "Upcoming": next episodes and season premieres with a date.

import { useEffect, useMemo, useState } from "react";
import type { AnimeInfoResponse } from "@/app/api/anime-info/route";
import { titleOf } from "./anilist";
import { fetchLatest, knownLatest } from "./manga/latest-chapter";
import { exportState, isSeen, markSeen, monthKey, STORAGE_EVENT } from "./storage";
import { isManga, type LibraryState } from "./state";

export type Notification = {
  id: string;
  kind: "episode" | "season" | "upcoming" | "chapter" | "soon" | "wrapped";
  /** ms: when a "soon" episode airs (`time` is when this heads-up first showed). */
  at?: number;
  animeId: number;
  title: string;
  /** Short chip, e.g. "EP 9" or "New season". */
  label: string;
  cover: string | null;
  banner: string | null;
  href: string;
  /** ms: when it aired / will air, for sorting and "2 days ago" / "in 3 days". */
  time: number;
  /** Ids this notification used before, so one already read stays read. */
  legacyIds?: string[];
};

const FIRST_KEY = "as:notif-first";

/** When this notification first showed up here (kept in this browser), so an announcement without a date doesn't read "1 minute ago" forever. */
function firstSeen(id: string, now: number): number {
  try {
    const all = JSON.parse(localStorage.getItem(FIRST_KEY) ?? "{}") as Record<string, number>;
    if (all[id]) return all[id];
    const keys = Object.keys(all);
    if (keys.length > 400) for (const k of keys.slice(0, keys.length - 400)) delete all[k];
    all[id] = now;
    localStorage.setItem(FIRST_KEY, JSON.stringify(all));
  } catch {}
  return now;
}

const EMPTY_INFO: AnimeInfoResponse = { media: {}, aired: [] };
const CACHE_KEY = "as:anime-info:v2";
const CACHE_MS = 10 * 60 * 1000;
/** Answers kept per tab: the bell, My List and History each ask about their own set of shows. */
const CACHE_KEPT = 4;
const asking = new Map<string, Promise<AnimeInfoResponse>>();

/** Which shows to ask about, most relevant first. */
function trackedIds(s: LibraryState) {
  // Only titles on AniList (numeric ids) have airing data.
  const onAniList = <T extends { id: unknown }>(l: T): l is T & { id: number } => typeof l.id === "number";
  const lists = Object.values(s.lists).filter(onAniList);
  const watching = lists.filter((l) => l.status === "CURRENT" || l.status === "REPEATING").map((l) => l.id);
  const planning = [...lists.filter((l) => l.status === "PLANNING").map((l) => l.id), ...s.watchlist.filter(onAniList).map((w) => w.id)];
  const recent = s.history.filter(onAniList).slice(0, 30).map((h) => h.id);
  const completed = lists
    .filter((l) => l.status === "COMPLETED")
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 120)
    .map((l) => l.id);
  return { watching: new Set([...watching, ...recent]), planning: new Set(planning), all: [...new Set([...watching, ...recent, ...planning, ...completed])] };
}

type SavedInfo = { key: string; at: number; data: AnimeInfoResponse };

function savedInfo(): SavedInfo[] {
  try {
    return (JSON.parse(sessionStorage.getItem(CACHE_KEY) ?? "[]") as SavedInfo[]).filter((c) => Date.now() - c.at < CACHE_MS);
  } catch {
    return [];
  }
}

export function fetchAnimeInfo(ids: number[]): Promise<AnimeInfoResponse> {
  const key = ids.slice().sort((a, b) => a - b).join(",");
  const saved = savedInfo().find((c) => c.key === key);
  if (saved) return Promise.resolve(saved.data);
  let job = asking.get(key);
  if (!job) {
    job = askAnimeInfo(key, ids).finally(() => asking.delete(key));
    asking.set(key, job);
  }
  return job;
}

async function askAnimeInfo(key: string, ids: number[]): Promise<AnimeInfoResponse> {
  const r = await fetch("/api/anime-info", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ids }),
  });
  if (!r.ok) throw new Error("Could not load anime info");
  const data = (await r.json()) as AnimeInfoResponse;
  try {
    sessionStorage.setItem(CACHE_KEY, JSON.stringify([{ key, at: Date.now(), data }, ...savedInfo().filter((c) => c.key !== key)].slice(0, CACHE_KEPT)));
  } catch {}
  return data;
}

function seasonLabel(n: { season: string | null; seasonYear: number | null; startDate: { year: number | null; month: number | null } }) {
  if (n.season && n.seasonYear) return `${n.season[0]}${n.season.slice(1).toLowerCase()} ${n.seasonYear}`;
  if (n.startDate.year) {
    return n.startDate.month
      ? new Date(n.startDate.year, n.startDate.month - 1).toLocaleDateString("en-US", { month: "short", year: "numeric" })
      : String(n.startDate.year);
  }
  return "TBA";
}

/** The manga the viewer is reading that can have new chapters, most recently touched first. */
function readingIds(s: LibraryState): number[] {
  return Object.values(s.lists)
    .filter((l) => typeof l.id === "number" && isManga(l) && (l.status === "CURRENT" || l.status === "REPEATING"))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 10)
    .map((l) => l.id as number);
}

export function buildNotifications(
  s: LibraryState,
  info: AnimeInfoResponse,
  chapters: Record<number, number> = {},
): { aired: Notification[]; upcoming: Notification[] } {
  const { watching, planning } = trackedIds(s);
  const aired: Notification[] = [];
  const upcoming: Notification[] = [];
  const now = Date.now();
  const progressOf = (id: number) => s.lists[id]?.progress ?? 0;

  for (const a of info.aired) {
    if (!watching.has(a.mediaId) && !planning.has(a.mediaId)) continue;
    if (progressOf(a.mediaId) >= a.episode) continue;
    const m = info.media[a.mediaId];
    if (!m) continue;
    aired.push({
      id: `ep:${a.mediaId}:${a.episode}`,
      kind: "episode",
      animeId: a.mediaId,
      title: titleOf(m.title),
      label: `EP ${a.episode}`,
      cover: m.coverImage.large,
      banner: m.bannerImage,
      href: `/watch/${a.mediaId}?ep=${a.episode}`,
      time: a.airingAt * 1000,
    });
  }

  for (const id of new Set([...watching, ...planning])) {
    const m = info.media[id];
    const next = m?.nextAiringEpisode;
    if (!m || !next || next.airingAt * 1000 - now > 14 * 86400_000) continue;
    // Under a day away for a show they're watching: a heads-up in New, then the episode's own notification when it airs.
    if (watching.has(id) && next.airingAt * 1000 - now <= 86400_000 && next.airingAt * 1000 > now) {
      aired.push({
        id: `soon:${id}:${next.episode}`,
        kind: "soon",
        animeId: id,
        title: titleOf(m.title),
        label: `EP ${next.episode} airs`,
        cover: m.coverImage.large,
        banner: m.bannerImage,
        href: `/anime/${id}`,
        time: firstSeen(`soon:${id}:${next.episode}`, now),
        at: next.airingAt * 1000,
      });
      continue;
    }
    upcoming.push({
      id: `next:${id}:${next.episode}`,
      kind: "upcoming",
      animeId: id,
      title: titleOf(m.title),
      label: `EP ${next.episode}`,
      cover: m.coverImage.large,
      banner: m.bannerImage,
      href: `/anime/${id}`,
      time: next.airingAt * 1000,
    });
  }

  // New seasons: sequels that are announced or airing, that the viewer hasn't started.
  const started = new Set(
    Object.values(s.lists)
      .filter((l) => l.status === "COMPLETED" || l.status === "CURRENT" || l.status === "REPEATING")
      .map((l) => l.id),
  );
  const seenSequel = new Set<number>();
  for (const m of Object.values(info.media)) {
    const status = s.lists[m.id]?.status;
    if (!(status === "COMPLETED" || status === "CURRENT" || status === "REPEATING" || status === "PLANNING")) continue;
    for (const e of m.relations.edges) {
      const n = e.node;
      if (e.relationType !== "SEQUEL" || n.type !== "ANIME" || started.has(n.id) || seenSequel.has(n.id)) continue;
      if (n.status !== "NOT_YET_RELEASED" && n.status !== "RELEASING") continue;
      seenSequel.add(n.id);
      const start = n.startDate.year ? new Date(n.startDate.year, (n.startDate.month ?? 1) - 1, n.startDate.day ?? 1).getTime() : 0;
      const base = {
        animeId: n.id,
        title: titleOf(n.title),
        cover: n.coverImage.large,
        banner: n.bannerImage ?? m.bannerImage,
        href: `/anime/${n.id}`,
      };
      aired.push({
        ...base,
        // One notification per sequel, whatever its status: going from announced to airing isn't a new one.
        id: `season:${n.id}`,
        legacyIds: [`season:${n.id}:NOT_YET_RELEASED`, `season:${n.id}:RELEASING`],
        kind: "season",
        label: n.status === "RELEASING" ? "New season · Airing" : `New season · ${seasonLabel(n)}`,
        time: n.status === "RELEASING" && start ? Math.min(start, now) : firstSeen(`season:${n.id}`, now),
      });
      if (n.status === "NOT_YET_RELEASED" && start > now) {
        upcoming.push({ ...base, id: `premiere:${n.id}`, kind: "upcoming", label: "Premiere", time: start });
      }
    }
  }

  // New chapters of manga they're reading.
  for (const [idText, latest] of Object.entries(chapters)) {
    const entry = s.lists[idText];
    if (!entry || !isManga(entry) || (entry.status !== "CURRENT" && entry.status !== "REPEATING")) continue;
    const read = Math.max(entry.progress, entry.lastChapter ?? 0);
    if (latest <= read) continue;
    const id = `ch:${entry.id}:${latest}`;
    aired.push({
      id,
      kind: "chapter",
      animeId: Number(entry.id),
      title: entry.title,
      label: latest - read > 1 ? `Ch. ${latest} · ${latest - read} new` : `Ch. ${latest}`,
      cover: entry.cover,
      banner: null,
      href: `/manga/${entry.id}`,
      time: firstSeen(id, now),
    });
  }

  // Last month's Wrapped, once there is something in it.
  const d = new Date(now);
  const last = monthKey(new Date(d.getFullYear(), d.getMonth() - 1));
  const lastMonth = s.activity?.[last];
  if (lastMonth && (lastMonth.e || lastMonth.c)) {
    aired.push({
      id: `wrapped:${last}`,
      kind: "wrapped",
      animeId: 0,
      title: `Your ${new Date(d.getFullYear(), d.getMonth() - 1).toLocaleDateString("en-US", { month: "long" })} Wrapped`,
      label: "Monthly recap",
      cover: null,
      banner: null,
      href: `/wrapped?m=${last}`,
      time: new Date(d.getFullYear(), d.getMonth(), 1).getTime(),
    });
  }

  return {
    aired: aired.sort((a, b) => b.time - a.time).slice(0, 60),
    upcoming: upcoming.sort((a, b) => a.time - b.time).slice(0, 60),
  };
}

/** Notifications plus unread state; refreshes when the library changes. */
export function useNotifications() {
  const [state, setState] = useState<LibraryState | null>(null);
  const [info, setInfo] = useState<AnimeInfoResponse | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const update = () => setState(exportState());
    update();
    window.addEventListener(STORAGE_EVENT, update);
    return () => window.removeEventListener(STORAGE_EVENT, update);
  }, []);

  const idsKey = useMemo(() => (state ? trackedIds(state).all.join(",") : ""), [state]);

  useEffect(() => {
    if (!idsKey) return;
    let cancelled = false;
    setLoading(true);
    fetchAnimeInfo(idsKey.split(",").map(Number))
      .then((d) => !cancelled && setInfo(d))
      .catch(() => {})
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [idsKey]);

  // Newest chapters of the manga they're reading: what's known from the last day at once, the rest looked up in the background.
  const readKey = useMemo(() => (state ? readingIds(state).join(",") : ""), [state]);
  const [chapters, setChapters] = useState<Record<number, number>>({});
  useEffect(() => {
    if (!readKey) return;
    const ids = readKey.split(",").map(Number);
    setChapters(knownLatest(ids));
    let stopped = false;
    void fetchLatest(ids, (id, top) => setChapters((c) => ({ ...c, [id]: top })), () => stopped);
    return () => {
      stopped = true;
    };
  }, [readKey]);

  const lists = useMemo(
    () => (state ? buildNotifications(state, info ?? EMPTY_INFO, chapters) : { aired: [], upcoming: [] }),
    [state, info, chapters],
  );
  const readN = (n: Notification) => !!state && [n.id, ...(n.legacyIds ?? [])].some((id) => isSeen(state.seen, id));
  const unread = state ? lists.aired.filter((n) => !readN(n)).length : 0;

  return {
    ...lists,
    unread,
    loading,
    isRead: (id: string) => {
      const n = lists.aired.find((x) => x.id === id);
      return !!state && [id, ...(n?.legacyIds ?? [])].some((i) => isSeen(state.seen, i));
    },
    setRead: (id: string, read: boolean) => markSeen([id], read),
    markAllRead: () => markSeen(lists.aired.map((n) => n.id)),
  };
}
