"use client";

// Watchlist, watch history and lists, kept in the viewer's browser. When the
// viewer is signed in, lib/sync.ts mirrors all of it to their account.

import {
  emptyState,
  isManga,
  fixScores,
  mergeState,
  upNext,
  type CustomList,
  type Favorite,
  type HistoryEntry,
  type LibraryState,
  type ListEntry,
  type ListStatus,
  type MediaId,
  type MonthActivity,
  type Position,
  type Profile,
  type SavedAnime,
  type WatchlistEntry,
} from "./state";

export type { CustomList, Favorite, HistoryEntry, ListEntry, ListStatus, MediaId, Profile, SavedAnime } from "./state";

const LIST_KEY = "as:watchlist";
const HISTORY_KEY = "as:history";
const PREFS_KEY = "as:prefs";
const LISTS_KEY = "as:lists";
const FAVORITES_KEY = "as:favorites";
const CUSTOM_KEY = "as:custom-lists";
const PROFILE_KEY = "as:profile";
const SEEN_KEY = "as:seen";
const REMOVED_KEY = "as:removed";
const ACTIVITY_KEY = "as:activity";
const POS_PREFIX = "as:pos:";
/** Fired on every change, for the UI. */
export const STORAGE_EVENT = "as:storage";
/** Fired only for changes made on this device, for sync. */
export const LOCAL_CHANGE_EVENT = "as:local-change";
/** Fired (detail: ListEntry | { id, removed: true }) when the viewer changes a list entry here. */
export const LIST_CHANGE_EVENT = "as:list-change";

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown, local = true) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    window.dispatchEvent(new Event(STORAGE_EVENT));
    if (local) window.dispatchEvent(new Event(LOCAL_CHANGE_EVENT));
  } catch {
    /* storage unavailable (private mode etc.) */
  }
}

function getRemoved(): LibraryState["removed"] {
  return read(REMOVED_KEY, emptyState().removed);
}

function markRemoved(kind: "history" | "watchlist" | "lists", id: MediaId) {
  const r = getRemoved();
  (r[kind] ??= {})[id] = Date.now();
  write(REMOVED_KEY, r);
}

/**
 * Drop list entries that came from AniList but aren't on the AniList list any more (deleted
 * there). Entries added on Mayoi are kept, unless `mirrored` (a connected account pushes every change to AniList):
 * then an AniList title that wasn't touched here for 15 minutes and isn't on AniList was deleted there too.
 * Returns how many were removed.
 */
export function removeMissingAniListEntries(keep: Set<number>, mirrored = false): number {
  const lists = getLists();
  let n = 0;
  const settled = Date.now() - 15 * 60_000;
  for (const [k, e] of Object.entries(lists)) {
    if (keep.has(Number(k))) continue;
    // (Titles with text ids, from other sources, were never on AniList.)
    if (e.from !== "anilist" && !(mirrored && typeof e.id === "number" && e.updatedAt < settled)) continue;
    delete lists[k];
    markRemoved("lists", e.id);
    n++;
  }
  if (n) {
    write(LISTS_KEY, lists);
    window.dispatchEvent(new Event(STORAGE_EVENT));
    window.dispatchEvent(new Event(LOCAL_CHANGE_EVENT));
  }
  return n;
}

export function getWatchlist(): WatchlistEntry[] {
  return read<WatchlistEntry[]>(LIST_KEY, []);
}

export function inWatchlist(id: MediaId) {
  return getWatchlist().some((a) => a.id === id);
}

export function toggleWatchlist(anime: SavedAnime): boolean {
  const list = getWatchlist();
  const exists = list.some((a) => a.id === anime.id);
  if (exists) markRemoved("watchlist", anime.id);
  write(LIST_KEY, exists ? list.filter((a) => a.id !== anime.id) : [{ ...anime, addedAt: Date.now() }, ...list]);
  return !exists;
}

/** One entry per anime: the episode most recently watched. */
export function getHistory(): HistoryEntry[] {
  return read<HistoryEntry[]>(HISTORY_KEY, []).sort((a, b) => b.updatedAt - a.updatedAt);
}

/** What to offer for a show in the history: the episode as it was left, or the next one (null: nothing yet). */
export function continueFrom(h: HistoryEntry): HistoryEntry | null {
  return upNext(h, (episode) => getPosition(h.id, episode));
}

/** Whether a position counts as having watched the episode (Settings → sync threshold). */
export function isWatched(time: number, duration: number) {
  return duration > 0 && time / duration >= getPrefs().syncThreshold;
}

export function getActivity(): Record<string, MonthActivity> {
  return read<Record<string, MonthActivity>>(ACTIVITY_KEY, {});
}

/** "2026-12": this month, in the viewer's own calendar. */
export function monthKey(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** "2026-12-23": today, in the viewer's own calendar (toISOString() is UTC, a day off in the evening or early morning). */
export function dayKey(d = new Date()) {
  return `${monthKey(d)}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Count one finished episode or chapter towards this month's Wrapped. */
function countActivity(title: SavedAnime, add: { e?: number; m?: number; c?: number }) {
  const all = getActivity();
  const key = monthKey();
  const month = (all[key] ??= { e: 0, m: 0, c: 0, top: {} });
  month.e += add.e ?? 0;
  month.m += add.m ?? 0;
  month.c += add.c ?? 0;
  const t = (month.top[title.id] ??= { n: 0, title: title.title, cover: title.cover, manga: isManga(title) || undefined });
  t.n += 1;
  const day = ((month.days ??= {})[String(new Date().getDate()).padStart(2, "0")] ??= {});
  day[title.id] = (day[title.id] ?? 0) + 1;
  // Only the most-finished titles are kept (state.ts keeps 30 as well).
  const keep = Object.entries(month.top).sort((a, b) => b[1].n - a[1].n).slice(0, 30);
  month.top = Object.fromEntries(keep);
  write(ACTIVITY_KEY, all);
}

export function saveProgress(entry: Omit<HistoryEntry, "updatedAt">) {
  const prefs = getPrefs();
  if (prefs.pauseHistory) return;
  const now = Date.now();
  // The moment an episode first counts as watched, it goes into this month's Wrapped (once per episode).
  const before = getPosition(entry.id, entry.episode);
  if (isWatched(entry.time, entry.duration) && !(before && isWatched(before.t, before.d))) {
    countActivity(entry, { e: 1, m: Math.round(entry.duration / 60) });
  }
  const rest = getHistory().filter((h) => h.id !== entry.id);
  write(HISTORY_KEY, [{ ...entry, updatedAt: now }, ...rest].slice(0, 200));
  write(`${POS_PREFIX}${entry.id}:${entry.episode}`, { t: entry.time, d: entry.duration, u: now });

  // Finishing an episode moves the show along in the viewer's list.
  if (prefs.autoSyncList && isWatched(entry.time, entry.duration)) {
    const cur = getLists()[entry.id];
    // Only shows already in the list and being watched move along; nothing is added on its own, and Planning/Paused etc. are left alone.
    const tracking = !!cur && (cur.status === "CURRENT" || cur.status === "REPEATING");
    if (tracking && (!cur || cur.progress < entry.episode)) {
      const done = !!entry.episodes && entry.episode >= entry.episodes;
      setListEntry({
        id: entry.id,
        title: entry.title,
        cover: entry.cover,
        format: entry.format,
        episodes: entry.episodes,
        status: done ? "COMPLETED" : cur?.status === "REPEATING" ? "REPEATING" : "CURRENT",
        progress: entry.episode,
        score: cur?.score ?? 0,
        from: cur?.from ?? "site",
        ...keepDetails(cur, done ? "COMPLETED" : "CURRENT"),
      });
    }
  }
}

export function getPosition(id: MediaId, episode: number): Position | null {
  return read<Position | null>(`${POS_PREFIX}${id}:${episode}`, null);
}

export function removeHistory(id: MediaId) {
  markRemoved("history", id);
  write(HISTORY_KEY, getHistory().filter((h) => h.id !== id));
}

/** Forget every watched show and playback position (synced as deletions). */
export function clearHistory() {
  const now = Date.now();
  const removed = getRemoved();
  for (const h of getHistory()) removed.history[h.id] = now;
  // Without this mark the account would hand every position back at the next sync.
  removed.clearedAt = now;
  write(REMOVED_KEY, removed);
  write(HISTORY_KEY, []);
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith(POS_PREFIX)) localStorage.removeItem(k);
  } catch {
    /* storage unavailable */
  }
}

export function getLists(): Record<string, ListEntry> {
  return fixScores(read<Record<string, ListEntry>>(LISTS_KEY, {}));
}

/**
 * The fields a quick change (status menu, finishing an episode) shouldn't lose:
 * dates, rewatches and notes. Fills the start / end date like AniList does.
 */
function keepDetails(cur: ListEntry | undefined, status: ListStatus) {
  const today = dayKey();
  return {
    startedAt: cur?.startedAt ?? (status === "CURRENT" || status === "COMPLETED" ? today : undefined),
    completedAt: cur?.completedAt ?? (status === "COMPLETED" ? today : undefined),
    repeat: cur?.repeat,
    notes: cur?.notes,
  };
}

export function setListEntry(entry: Omit<ListEntry, "updatedAt">) {
  const full = { ...entry, updatedAt: Date.now() };
  write(LISTS_KEY, { ...getLists(), [entry.id]: full });
  window.dispatchEvent(new CustomEvent(LIST_CHANGE_EVENT, { detail: full }));
}

/** How far a manga list entry is read, as a chapter number: 22.5 when you read that, else its whole progress. */
export function readTo(e: ListEntry | null | undefined): number {
  if (!e) return 0;
  return e.lastChapter !== undefined && Math.floor(e.lastChapter) === e.progress ? e.lastChapter : e.progress;
}

/**
 * Record that a manga chapter was read: moves progress forward (never back) for a manga already in the list
 * and marks it Reading, or Completed at the last chapter. Pushed to AniList if linked. Only the reader calls
 * this, once you really finished the chapter.
 */
export function markChapterRead(manga: SavedAnime, chapter: number) {
  const prefs = getPrefs();
  if (prefs.pauseHistory || !Number.isFinite(chapter) || chapter <= 0) return;
  const cur = getLists()[manga.id];
  // A chapter you hadn't read before counts towards this month's Wrapped, in your list or not.
  if (!cur || chapter > readTo(cur)) countActivity({ ...manga, type: "MANGA" }, { c: 1 });
  if (!prefs.autoSyncList) return;
  // Reading something that isn't in the list doesn't add it; an older chapter changes nothing.
  if (!cur || chapter <= readTo(cur)) return;
  if (cur.status !== "CURRENT" && cur.status !== "REPEATING" && cur.status !== "PLANNING") return;
  // Progress is the chapter's own whole number (10.5 is part of 10), never more than the total, so it can't
  // depend on which sources are loaded or how many side chapters the list has.
  const whole = Math.floor(chapter);
  const n = Math.max(cur.progress, Math.min(whole, manga.chapters ?? Infinity));
  const done = !!manga.chapters && whole >= manga.chapters;
  setListEntry({
    ...manga,
    type: "MANGA",
    status: done ? "COMPLETED" : cur.status === "REPEATING" ? "REPEATING" : "CURRENT",
    progress: n,
    lastChapter: whole === n ? chapter : undefined,
    score: cur.score ?? 0,
    from: cur.from ?? "site",
    ...keepDetails(cur, done ? "COMPLETED" : "CURRENT"),
  });
}

export function setListStatus(anime: SavedAnime, status: ListStatus | null) {
  const lists = getLists();
  if (!status) {
    delete lists[anime.id];
    write(LISTS_KEY, lists);
    markRemoved("lists", anime.id);
    window.dispatchEvent(new CustomEvent(LIST_CHANGE_EVENT, { detail: { id: anime.id, removed: true } }));
    return;
  }
  const cur = lists[anime.id];
  // Completed means all of it: episodes left unticked would keep their spoiler covers and count as unwatched.
  const total = status === "COMPLETED" ? ((isManga(anime) ? anime.chapters : anime.episodes) ?? 0) : 0;
  setListEntry({
    ...anime,
    status,
    progress: Math.max(cur?.progress ?? 0, total),
    score: cur?.score ?? 0,
    from: cur?.from ?? "site",
    ...keepDetails(cur, status),
  });
}

export function getFavorites(): Record<string, Favorite> {
  return read<Record<string, Favorite>>(FAVORITES_KEY, {});
}

export function isFavorite(id: MediaId) {
  return !!getFavorites()[id]?.on;
}

export function toggleFavorite(anime: SavedAnime): boolean {
  const on = !isFavorite(anime.id);
  write(FAVORITES_KEY, { ...getFavorites(), [anime.id]: { ...anime, on, updatedAt: Date.now() } });
  return on;
}

export function getCustomLists(): CustomList[] {
  return Object.values(read<Record<string, CustomList>>(CUSTOM_KEY, {}))
    .filter((l) => !l.deleted)
    .sort((a, b) => a.name.localeCompare(b.name));
}

function saveCustomList(list: CustomList) {
  write(CUSTOM_KEY, { ...read<Record<string, CustomList>>(CUSTOM_KEY, {}), [list.id]: { ...list, updatedAt: Date.now() } });
}

export function createCustomList(name: string): CustomList {
  const list: CustomList = { id: Math.random().toString(36).slice(2, 10), name: name.trim(), items: [], updatedAt: Date.now() };
  saveCustomList(list);
  return list;
}

export function deleteCustomList(id: string) {
  const list = read<Record<string, CustomList>>(CUSTOM_KEY, {})[id];
  if (list) saveCustomList({ ...list, items: [], deleted: true });
}

export function toggleInCustomList(id: string, anime: SavedAnime) {
  const list = read<Record<string, CustomList>>(CUSTOM_KEY, {})[id];
  if (!list) return;
  const has = list.items.some((a) => a.id === anime.id);
  saveCustomList({ ...list, items: has ? list.items.filter((a) => a.id !== anime.id) : [anime, ...list.items] });
}

export function getProfile(): Profile {
  return read<Profile>(PROFILE_KEY, { updatedAt: 0 });
}

export function setProfile(p: Partial<Profile>) {
  write(PROFILE_KEY, { ...getProfile(), ...p, updatedAt: Date.now() });
}

export function getSeen(): Record<string, number> {
  return read<Record<string, number>>(SEEN_KEY, {});
}

export function isSeen(seen: Record<string, number>, id: string) {
  return (seen[id] ?? 0) > 0;
}

/** Mark notifications read (or unread again). */
export function markSeen(ids: string[], read = true) {
  const seen = getSeen();
  const now = Date.now();
  let changed = false;
  for (const id of ids) {
    if (isSeen(seen, id) !== read) {
      seen[id] = read ? now : -now;
      changed = true;
    }
  }
  if (changed) write(SEEN_KEY, seen);
}

/** Forget this browser's library: lists, history, favourites, profile. Used when another account signs in here. */
export function clearLibrary() {
  try {
    for (const k of [HISTORY_KEY, LIST_KEY, LISTS_KEY, FAVORITES_KEY, CUSTOM_KEY, PROFILE_KEY, SEEN_KEY, REMOVED_KEY, ACTIVITY_KEY]) localStorage.removeItem(k);
    for (const k of Object.keys(localStorage)) if (k.startsWith(POS_PREFIX)) localStorage.removeItem(k);
  } catch {
    /* storage unavailable */
  }
  window.dispatchEvent(new Event(STORAGE_EVENT));
}

/** Everything above, as one document for syncing. */
export function exportState(): LibraryState {
  const positions: Record<string, Position> = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith(POS_PREFIX)) {
        const p = read<Position | null>(k, null);
        if (p) positions[k.slice(POS_PREFIX.length)] = p;
      }
    }
  } catch {
    /* storage unavailable */
  }
  return {
    history: getHistory(),
    watchlist: getWatchlist(),
    positions,
    lists: getLists(),
    favorites: getFavorites(),
    customLists: read<Record<string, CustomList>>(CUSTOM_KEY, {}),
    profile: getProfile(),
    seen: getSeen(),
    removed: getRemoved(),
    activity: getActivity(),
  };
}

/**
 * Merge a document (from the server or an import) into this browser.
 * `local` marks it as a change made here, so it gets pushed to the account.
 */
export function importState(incoming: Partial<LibraryState>, local = false) {
  const before = exportState();
  const s = mergeState(before, incoming);
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(s.history));
    localStorage.setItem(LIST_KEY, JSON.stringify(s.watchlist));
    localStorage.setItem(LISTS_KEY, JSON.stringify(s.lists));
    localStorage.setItem(FAVORITES_KEY, JSON.stringify(s.favorites));
    localStorage.setItem(CUSTOM_KEY, JSON.stringify(s.customLists));
    localStorage.setItem(PROFILE_KEY, JSON.stringify(s.profile));
    localStorage.setItem(SEEN_KEY, JSON.stringify(s.seen));
    localStorage.setItem(REMOVED_KEY, JSON.stringify(s.removed));
    localStorage.setItem(ACTIVITY_KEY, JSON.stringify(s.activity ?? {}));
    for (const [k, p] of Object.entries(s.positions)) {
      if (before.positions[k]?.u !== p.u || !before.positions[k]) localStorage.setItem(POS_PREFIX + k, JSON.stringify(p));
    }
    // History cleared on another device.
    for (const k of Object.keys(before.positions)) if (!s.positions[k]) localStorage.removeItem(POS_PREFIX + k);
  } catch {
    return;
  }
  window.dispatchEvent(new Event(STORAGE_EVENT));
  if (local) window.dispatchEvent(new Event(LOCAL_CHANGE_EVENT));
}

export type Audio = "sub" | "dub";
export type Prefs = {
  /** Play the next episode when one ends. */
  autoplay: boolean;
  /** Start playing as soon as an episode opens. */
  autoStart: boolean;
  autoSkip: boolean;
  /** Clicking a time (like 5:05) in a comment jumps the player to it. */
  commentSeek: boolean;
  audio?: Audio;
  hideSpoilers: boolean;
  /** Keep an episode's comments closed until asked (they can contain spoilers). */
  hideComments: boolean;
  /** Starting server for shows without their own choice; "" = automatic (first available). */
  preferredSource: string;
  /** Server picked per show (anime id → provider id); takes priority. */
  sourceFor: Record<string, string>;
  episodeLayout: "auto" | "list" | "grid";
  /** Manga source whose chapters come first; "" = automatic (fastest first, from how quickly each showed pages here). */
  mangaSource: string;
  /** Second, third, … choice after `mangaSource`: sources whose chapters fill in what the ones before lack. */
  mangaSourceMore: string[];
  /** Open a chapter from the fastest other source when one fails or loads slowly. */
  mangaAutoSwitch: boolean;
  /** Stop recording history and positions in this browser. */
  pauseHistory: boolean;
  /** Show Continue Watching on the home page. */
  homeHistory: boolean;
  /** Play music under the Wrapped story (its speaker button). */
  wrappedMusic: boolean;
  /** The last month ("2026-12") whose Wrapped story was played: a new one starts by itself, once. */
  wrappedPlayed: string;
  /** Move "Watching"/"Re-watching" list progress along as episodes are finished. */
  autoSyncList: boolean;
  /** Share of an episode (0–1) that counts as watched. */
  syncThreshold: number;
  /** Where clicking an anime card goes. */
  openOn: "info" | "watch";
  theme: "dark" | "black";
  /** Accent colour preset id (see ACCENTS). */
  accent: string;
  /** Corner roundness, 0–100 (50 = default). */
  radius: number;
  cardSize: "medium" | "large";
  /** Downloads: wait for Wi-Fi (where the browser says which one it's on). */
  dlWifi: boolean;
  /** Downloads: delete a day after it was read or watched to the end. */
  dlDelete: boolean;
  /** Downloads: the most they may take up, in GB; 0 for no limit. */
  dlLimit: number;
};

export { ACCENTS } from "./state";

const DEFAULT_PREFS: Prefs = {
  autoplay: true,
  autoStart: true,
  autoSkip: false,
  commentSeek: true,
  hideSpoilers: true,
  hideComments: false,
  preferredSource: "",
  sourceFor: {},
  episodeLayout: "auto",
  mangaSource: "",
  mangaSourceMore: [],
  mangaAutoSwitch: true,
  pauseHistory: false,
  homeHistory: true,
  wrappedMusic: true,
  wrappedPlayed: "",
  autoSyncList: true,
  syncThreshold: 0.8,
  openOn: "info",
  theme: "dark",
  accent: "pink",
  radius: 50,
  cardSize: "medium",
  dlWifi: true,
  dlDelete: true,
  dlLimit: 5,
};

export const APPEARANCE_EVENT = "as:appearance";

export function getPrefs(): Prefs {
  return { ...DEFAULT_PREFS, ...read<Partial<Prefs>>(PREFS_KEY, {}) };
}

/** Put every preference back to its default (lists and history are untouched). */
export function resetPrefs() {
  write(PREFS_KEY, DEFAULT_PREFS, false);
  window.dispatchEvent(new Event(APPEARANCE_EVENT));
}

/** Calls `fn` whenever preferences change, here or in another tab. Returns the unsubscribe. */
export function onPrefsChange(fn: () => void): () => void {
  const other = (e: StorageEvent) => (e.key === PREFS_KEY || e.key === null) && fn();
  window.addEventListener(APPEARANCE_EVENT, fn);
  window.addEventListener("storage", other);
  return () => {
    window.removeEventListener(APPEARANCE_EVENT, fn);
    window.removeEventListener("storage", other);
  };
}

export function setPrefs(p: Partial<Prefs>) {
  write(PREFS_KEY, { ...getPrefs(), ...p }, false);
  window.dispatchEvent(new Event(APPEARANCE_EVENT));
}
