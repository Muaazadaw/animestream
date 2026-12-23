// The viewer's library as one document: watch history, playback positions,
// watchlist and imported AniList/MAL lists. The browser keeps a copy in
// localStorage; signed-in accounts also keep one on the server, and the two are
// merged entry by entry (newest wins) so several devices can watch at once.

/** An AniList id, or the source key of a title that isn't on AniList (always a string). */
export type MediaId = number | string;

export type SavedAnime = {
  /** AniList id; for titles not on AniList, the source key ("bd-the-fiancees-live-together", see lib/manga/external). */
  id: MediaId;
  title: string;
  cover: string | null;
  /** AniList's wide banner, for wide cards (Continue Watching). */
  banner?: string | null;
  format?: string | null;
  episodes?: number | null;
  /** "MANGA" for manga (progress counts chapters); anime when missing. */
  type?: "ANIME" | "MANGA";
  /** Manga only: total chapters, if known. */
  chapters?: number | null;
  /** Manga only: "KR" / "CN" / "TW" make it a manhwa or manhua (see formatLabel). */
  countryOfOrigin?: string | null;
};

const MANGA_FORMATS = new Set(["MANGA", "NOVEL", "ONE_SHOT"]);

/** Whether a saved entry is manga (older entries have no type, so the format decides). */
export function isManga(a: Pick<SavedAnime, "type" | "format">) {
  return a.type === "MANGA" || (!a.type && !!a.format && MANGA_FORMATS.has(a.format));
}

export type HistoryEntry = SavedAnime & {
  episode: number;
  time: number;
  duration: number;
  updatedAt: number;
};

export type WatchlistEntry = SavedAnime & { addedAt?: number };

export type ListStatus = "CURRENT" | "PLANNING" | "COMPLETED" | "PAUSED" | "DROPPED" | "REPEATING";

export const LIST_STATUSES: { id: ListStatus; label: string }[] = [
  { id: "CURRENT", label: "Watching" },
  { id: "PLANNING", label: "Planning" },
  { id: "COMPLETED", label: "Completed" },
  { id: "PAUSED", label: "Paused" },
  { id: "DROPPED", label: "Dropped" },
  { id: "REPEATING", label: "Rewatching" },
];

export type ListEntry = SavedAnime & {
  status: ListStatus;
  /** Episodes watched. */
  progress: number;
  /** Manga: the exact chapter last read (22.5), kept while it is part of `progress` (22); see readTo(). */
  lastChapter?: number;
  /** 0–100, 0 = unscored. */
  score: number;
  updatedAt: number;
  from?: "anilist" | "mal" | "site";
  /** "YYYY-MM-DD"; null when cleared, missing when never set. */
  startedAt?: string | null;
  completedAt?: string | null;
  /** Times rewatched / reread. */
  repeat?: number;
  notes?: string | null;
};

/** Playback position of one episode; key is "<animeId>:<episode>". */
export type Position = { t: number; d: number; u?: number };

/** Accent presets: [main, secondary]. */
export const ACCENTS: Record<string, { label: string; colors: [string, string] }> = {
  pink: { label: "Mayoi (default)", colors: ["#d03a73", "#d03a73"] },
  rose: { label: "Bright pink", colors: ["#ff5c8a", "#a874ff"] },
  violet: { label: "Violet", colors: ["#b69cff", "#7c5cff"] },
  blue: { label: "Blue", colors: ["#4ea8ff", "#6c7bff"] },
  green: { label: "Green", colors: ["#3ddc97", "#22b3a6"] },
  orange: { label: "Orange", colors: ["#ff9f43", "#ff6b6b"] },
  red: { label: "Red", colors: ["#ff4d5e", "#ff7a59"] },
  // Darker, deeper tones.
  crimson: { label: "Crimson", colors: ["#b3123a", "#7a0f2e"] },
  wine: { label: "Wine", colors: ["#8e1f4f", "#5b1a6e"] },
  plum: { label: "Plum", colors: ["#7b3fa0", "#4a2a8a"] },
  indigo: { label: "Indigo", colors: ["#4b49c8", "#2f2f8f"] },
  navy: { label: "Navy", colors: ["#2b5fb8", "#1d3d7a"] },
  teal: { label: "Deep teal", colors: ["#13867a", "#0f5f63"] },
  forest: { label: "Forest", colors: ["#2e7d4f", "#1f5a3d"] },
  amber: { label: "Burnt orange", colors: ["#c2561a", "#8f3a12"] },
  slate: { label: "Slate", colors: ["#5c6b80", "#3e4a5c"] },
};

export type Favorite = SavedAnime & { on: boolean; updatedAt: number };

export type CustomList = {
  id: string;
  name: string;
  items: SavedAnime[];
  updatedAt: number;
  /** Kept as a tombstone so the deletion syncs. */
  deleted?: boolean;
};

export type AniListLink = {
  token: string;
  /** ms timestamp the token stops working. */
  expiresAt: number;
  userId: number;
  name: string;
  avatar: string | null;
  /** Push progress and status changes to AniList as they happen. */
  autoSync: boolean;
};

export type Profile = {
  avatar?: string | null;
  /** The AniList profile banner, shown behind the profile header. */
  banner?: string | null;
  /** Two-way link via AniList login (needs the site's AniList client id). */
  anilist?: AniListLink | null;
  /** One-way link: a public AniList username whose list is re-imported automatically. */
  anilistUser?: string | null;
  updatedAt: number;
};

/** What was watched and read in one calendar month ("2026-12"), counted as it happens (the Wrapped page reads it). */
export type MonthActivity = {
  /** Episodes finished. */
  e: number;
  /** Minutes of those episodes. */
  m: number;
  /** Chapters read. */
  c: number;
  /** The titles of the month by how much of each was finished, keyed by id. */
  top: Record<string, { n: number; title: string; cover: string | null; manga?: boolean }>;
  /** Day of the month ("07") → title id → episodes or chapters finished that day. Missing in months from before days were counted. */
  days?: Record<string, Record<string, number>>;
};

const TOP_KEPT = 30;
const MONTHS_KEPT = 18;

export type LibraryState = {
  history: HistoryEntry[];
  watchlist: WatchlistEntry[];
  positions: Record<string, Position>;
  lists: Record<string, ListEntry>;
  favorites: Record<string, Favorite>;
  customLists: Record<string, CustomList>;
  profile: Profile;
  /** Notification id → time marked read (positive) or marked unread again (negative). */
  seen: Record<string, number>;
  /** Deletions, so a removal on one device isn't undone by another: id → time. */
  removed: { history: Record<string, number>; watchlist: Record<string, number>; lists?: Record<string, number> };
  /** Month ("YYYY-MM") → counts; missing in libraries saved before Wrapped existed. */
  activity?: Record<string, MonthActivity>;
};

/** Two devices' counts of the same month: each number is the larger one (a device never loses what the other counted). */
function mergeActivity(a: Record<string, MonthActivity> = {}, b: Record<string, MonthActivity> = {}): Record<string, MonthActivity> {
  const out: Record<string, MonthActivity> = {};
  for (const month of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const x = a[month];
    const y = b[month];
    const top: MonthActivity["top"] = { ...x?.top };
    for (const [id, t] of Object.entries(y?.top ?? {})) if (!top[id] || t.n > top[id].n) top[id] = t;
    const days: NonNullable<MonthActivity["days"]> = {};
    for (const known of [x?.days, y?.days]) {
      for (const [day, ids] of Object.entries(known ?? {})) {
        for (const [id, n] of Object.entries(ids)) (days[day] ??= {})[id] = Math.max(days[day]?.[id] ?? 0, n);
      }
    }
    out[month] = {
      e: Math.max(x?.e ?? 0, y?.e ?? 0),
      m: Math.max(x?.m ?? 0, y?.m ?? 0),
      c: Math.max(x?.c ?? 0, y?.c ?? 0),
      top: Object.fromEntries(Object.entries(top).sort((p, q) => q[1].n - p[1].n).slice(0, TOP_KEPT)),
      ...(Object.keys(days).length ? { days } : {}),
    };
  }
  return Object.fromEntries(Object.entries(out).sort((p, q) => (p[0] < q[0] ? 1 : -1)).slice(0, MONTHS_KEPT));
}

export function emptyState(): LibraryState {
  return {
    history: [],
    watchlist: [],
    positions: {},
    lists: {},
    favorites: {},
    customLists: {},
    profile: { updatedAt: 0 },
    seen: {},
    removed: { history: {}, watchlist: {}, lists: {} },
    activity: {},
  };
}

function newer<T>(a: T | undefined, b: T | undefined, time: (x: T) => number): T | undefined {
  if (!a) return b;
  if (!b) return a;
  return time(b) > time(a) ? b : a;
}

function maxMap(a: Record<string, number> = {}, b: Record<string, number> = {}) {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = Math.max(out[k] ?? 0, v);
  return out;
}

export function mergeState(a: Partial<LibraryState>, b: Partial<LibraryState>): LibraryState {
  const removed = {
    history: maxMap(a.removed?.history, b.removed?.history),
    watchlist: maxMap(a.removed?.watchlist, b.removed?.watchlist),
    lists: maxMap(a.removed?.lists, b.removed?.lists),
  };

  const history = new Map<MediaId, HistoryEntry>();
  for (const h of [...(a.history ?? []), ...(b.history ?? [])]) {
    history.set(h.id, newer(history.get(h.id), h, (x) => x.updatedAt)!);
  }

  const watchlist = new Map<MediaId, WatchlistEntry>();
  for (const w of [...(a.watchlist ?? []), ...(b.watchlist ?? [])]) {
    watchlist.set(w.id, newer(watchlist.get(w.id), w, (x) => x.addedAt ?? 0)!);
  }

  const positions: Record<string, Position> = { ...a.positions };
  for (const [k, p] of Object.entries(b.positions ?? {})) positions[k] = newer(positions[k], p, (x) => x.u ?? 0)!;

  const lists: Record<string, ListEntry> = { ...a.lists };
  for (const [k, l] of Object.entries(b.lists ?? {})) lists[k] = newer(lists[k], l, (x) => x.updatedAt)!;
  // A list entry removed after its last change stays removed (on every device).
  for (const [k, l] of Object.entries(lists)) if ((removed.lists[k] ?? 0) >= l.updatedAt) delete lists[k];

  const favorites: Record<string, Favorite> = { ...a.favorites };
  for (const [k, f] of Object.entries(b.favorites ?? {})) favorites[k] = newer(favorites[k], f, (x) => x.updatedAt)!;

  const customLists: Record<string, CustomList> = { ...a.customLists };
  for (const [k, c] of Object.entries(b.customLists ?? {})) customLists[k] = newer(customLists[k], c, (x) => x.updatedAt)!;

  const profile = newer(a.profile, b.profile, (x) => x.updatedAt) ?? { updatedAt: 0 };

  // Newest read/unread action wins; keep the 300 most recent.
  const seenAll: Record<string, number> = { ...a.seen };
  for (const [k, v] of Object.entries(b.seen ?? {})) {
    if (!(k in seenAll) || Math.abs(v) > Math.abs(seenAll[k])) seenAll[k] = v;
  }
  const seen = Object.fromEntries(
    Object.entries(seenAll)
      .sort((x, y) => Math.abs(y[1]) - Math.abs(x[1]))
      .slice(0, 300),
  );

  return {
    history: [...history.values()]
      .filter((h) => (removed.history[h.id] ?? 0) < h.updatedAt)
      .sort((x, y) => y.updatedAt - x.updatedAt)
      .slice(0, 200),
    watchlist: [...watchlist.values()]
      .filter((w) => (removed.watchlist[w.id] ?? -1) < (w.addedAt ?? 0))
      .sort((x, y) => (y.addedAt ?? 0) - (x.addedAt ?? 0)),
    positions,
    lists,
    favorites,
    customLists,
    profile,
    seen,
    removed,
    activity: mergeActivity(a.activity, b.activity),
  };
}
