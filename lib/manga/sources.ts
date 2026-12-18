// Where manga chapters come from, shared by the server and the browser.

import type { Chapter } from "./mangadex";

/**
 * In default priority order: the first source with a chapter number supplies it, and this is the order of the
 * source picker. MangaFire first, then the others by how complete and how quick they were when timed on a
 * long-running series (each answered in 0.3–1.7 s; MangaDex is the quickest but only hosts the few official
 * chapters, so it comes last; Asura and MangaKatana only carry some series).
 */
export const MANGA_SOURCES = [
  { id: "mangafire", name: "MangaFire" },
  { id: "mangabuddy1", name: "MangaBuddy UK" },
  { id: "mangapill", name: "MangaPill" },
  { id: "mangabuddy", name: "MangaBuddy" },
  { id: "atsumaru", name: "Atsumaru" },
  { id: "weebcentral", name: "WeebCentral" },
  { id: "mangakatana", name: "MangaKatana" },
  { id: "asura", name: "Asura Scans" },
  { id: "mangadex", name: "MangaDex" },
  // Light novels from the novels service (lib/manga/lncrawl.ts); not a source to rank in Settings.
  { id: "lncrawl", name: "Light novels" },
] as const;

export type MangaSourceId = (typeof MANGA_SOURCES)[number]["id"];

/** Sources that stopped working stay in the list above so old chapter ids still resolve, but are no longer asked for or offered. MangaFire: its API now needs a token from obfuscated browser code (Dec 2026). */
const OFF: string[] = ["mangafire"];
export const ACTIVE_SOURCES = MANGA_SOURCES.filter((s) => !OFF.includes(s.id));

/** Each source's chapters for one manga, oldest first. Sources without any are left out. */
export type SourceChapters = Partial<Record<MangaSourceId, Chapter[]>>;

const PREFIXES: Record<string, MangaSourceId> = {
  mk: "mangakatana",
  mp: "mangapill",
  as: "asura",
  bd: "mangabuddy",
  mu: "mangabuddy1",
  wc: "weebcentral",
  mf: "mangafire",
  at: "atsumaru",
  an: "atsumaru",
  ln: "lncrawl",
};

/** The source a chapter id belongs to (MangaDex ids are plain UUIDs). */
export function sourceOf(chapterId: string): MangaSourceId {
  return PREFIXES[chapterId.slice(0, 3).replace("-", "")] ?? "mangadex";
}

export function sourceName(id: string): string {
  return MANGA_SOURCES.find((s) => s.id === id)?.name ?? id;
}

/** One list from all sources, oldest first: the `preferred` ones first (in the order given), then the fastest of the rest (default order until timed), each filling in numbers the ones before it lack. */
export function mergeChapters(
  sources: SourceChapters,
  preferred: string | string[] = "",
  speed: Partial<Record<string, number>> = {},
): Chapter[] {
  const first = (Array.isArray(preferred) ? preferred : [preferred]).filter(Boolean);
  const all = ACTIVE_SOURCES.map((s) => s.id);
  // After the chosen ones: sources timed on this device, fastest first, then the untimed in the default order.
  const rest = all.filter((id) => !first.includes(id)).sort((a, b) => (speed[a] ?? 1e9) - (speed[b] ?? 1e9));
  const order = [...first.filter((id): id is MangaSourceId => (all as string[]).includes(id)), ...rest];
  // Sources number their half chapters differently ("20.5" on one site is "21.5" on another), so the
  // first source with chapters supplies every number, decimals included; the rest only fill in whole
  // chapters it lacks. Mixing their decimals gave doubles and chapters in the wrong place.
  const have = new Set<string | number>();
  const out: Chapter[] = [];
  let primary: MangaSourceId | null = null;
  for (const id of order) {
    const list = sources[id];
    if (!list?.length) continue;
    primary ??= id;
    for (const c of list) {
      const n = parseFloat(c.number);
      // A number that isn't one (a special) can't be ordered or matched, so it's kept by its own id.
      const key = Number.isFinite(n) ? n : c.id;
      if (have.has(key) || (id !== primary && Number.isFinite(n) && !Number.isInteger(n))) continue;
      have.add(key);
      out.push(c);
    }
  }
  // Numbers first, in order; chapters with no number last, in the order they came.
  const rank = (c: Chapter) => parseFloat(c.number);
  return out.sort((x, y) => (Number.isFinite(rank(x)) ? (Number.isFinite(rank(y)) ? rank(x) - rank(y) : -1) : Number.isFinite(rank(y)) ? 1 : 0));
}
