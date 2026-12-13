// The dub release schedule (animeschedule.net's API; ANIMESCHEDULE_TOKEN is a Worker secret).
// AniList only knows when the Japanese episodes air, so the Dub tab of Latest Episodes is built
// from this: dub episodes that have aired, matched by title to the shows the home page already has.
// Server only.

import { animeByTitles, type LatestEpisode, type MediaCard } from "./anilist";
import { cached } from "./cache";

type Entry = { title?: string; romaji?: string; english?: string; native?: string; episodeDate: string; episodeNumber: number; airingStatus?: string };

const norm = (s?: string | null) => (s ?? "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** ISO week number and year of a date (animeschedule counts weeks that way). */
function isoWeek(d: Date): { week: number; year: number } {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  const jan1 = Date.UTC(t.getUTCFullYear(), 0, 1);
  return { week: Math.ceil(((t.getTime() - jan1) / 86400000 + 1) / 7), year: t.getUTCFullYear() };
}

/** The dub timetable for this week and the five before it (so Dub has a full page); empty without a token or when the API fails. Kept 15 minutes. */
function timetable(): Promise<Entry[]> {
  const token = process.env.ANIMESCHEDULE_TOKEN;
  if (!token) return Promise.resolve([]);
  return cached("dub:timetable:v3", { fresh: 900, keep: 3 * 86400, persist: (e) => e.length > 0 }, async () => {
    const weeks = [0, 1, 2, 3, 4, 5].map((n) => isoWeek(new Date(Date.now() - n * 7 * 86400000)));
    const got = await Promise.allSettled(
      weeks.map(async ({ week, year }) => {
        const res = await fetch(`https://animeschedule.net/api/v3/timetables/dub?week=${week}&year=${year}`, {
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) throw new Error(`animeschedule ${res.status}`);
        return (await res.json()) as Entry[];
      }),
    );
    const all = got.flatMap((g) => (g.status === "fulfilled" ? g.value : []));
    if (!all.length) throw new Error("animeschedule: no timetable");
    return all;
  }).catch(() => []);
}

/** Dub episodes that have aired, newest first, one card per show: matched by title to `pool`, else looked up on AniList. */
export function getDubEpisodes(pool: MediaCard[] | (() => Promise<MediaCard[]>)): Promise<LatestEpisode[]> {
  // The whole matched list is kept, so a home render doesn't redo the title matching and AniList lookups.
  // `pool` can be a function: it is only called when the list has to be built, so a cached list is
  // read at the same time as the page's other data instead of after it.
  return cached(
    "dub:episodes:v1",
    { fresh: 600, freshFor: (l) => (l.length ? 600 : 30), keep: 3 * 86400, persist: (l) => l.length > 0 },
    async () => buildDubEpisodes(typeof pool === "function" ? await pool() : pool),
  );
}

async function buildDubEpisodes(pool: MediaCard[]): Promise<LatestEpisode[]> {
  const entries = await timetable();
  if (!entries.length) return [];
  const byTitle = new Map<string, MediaCard>();
  for (const m of pool) for (const t of [m.title.english, m.title.romaji, m.title.native]) if (norm(t)) byTitle.set(norm(t), m);
  const now = Date.now();
  const names = (e: Entry) => [e.english, e.romaji, e.native, e.title].filter((t): t is string => !!norm(t));
  const aired = entries
    .map((e) => ({ e, at: Date.parse(e.episodeDate) }))
    .filter(({ at }) => Number.isFinite(at) && at <= now)
    .sort((a, b) => b.at - a.at);

  // Shows the home page doesn't have: one AniList search each (at most 40, cached a day). A hit only counts
  // when one of its names is one of the timetable's, so a loose search match never lands on the wrong show.
  const missing = [...new Set(aired.filter(({ e }) => !names(e).some((t) => byTitle.has(norm(t)))).map(({ e }) => names(e)[0]).filter(Boolean))].slice(0, 40);
  const found = await animeByTitles(missing).catch(() => []);
  found.forEach((m, i) => {
    if (!m) return;
    const theirs = new Set([m.title.english, m.title.romaji, m.title.native].map(norm).filter(Boolean));
    const entry = aired.find(({ e }) => names(e)[0] === missing[i])?.e;
    if (entry && names(entry).some((t) => theirs.has(norm(t)))) for (const t of names(entry)) byTitle.set(norm(t), m);
  });

  const out: LatestEpisode[] = [];
  const shows = new Set<number>();
  for (const { e, at } of aired) {
    const media = names(e).map((t) => byTitle.get(norm(t))).find(Boolean);
    // Newest episode only: the list has one card per show.
    if (!media || shows.has(media.id)) continue;
    shows.add(media.id);
    out.push({ media, episode: e.episodeNumber, airingAt: Math.floor(at / 1000) });
  }
  return out;
}
