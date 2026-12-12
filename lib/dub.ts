// The dub release schedule (animeschedule.net's API; ANIMESCHEDULE_TOKEN is a Worker secret).
// AniList only knows when the Japanese episodes air, so the Dub tab of Latest Episodes is built
// from this: dub episodes that have aired, matched by title to the shows the home page already has.
// Server only.

import type { LatestEpisode, MediaCard } from "./anilist";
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

/** The dub timetable for this week and the two before it (so Dub has a full page); empty without a token or when the API fails. Kept 15 minutes. */
function timetable(): Promise<Entry[]> {
  const token = process.env.ANIMESCHEDULE_TOKEN;
  if (!token) return Promise.resolve([]);
  return cached("dub:timetable:v2", { fresh: 900, keep: 86400, persist: (e) => e.length > 0 }, async () => {
    const weeks = [0, 1, 2].map((n) => isoWeek(new Date(Date.now() - n * 7 * 86400000)));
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

/** Dub episodes that have aired, newest first, for the shows in `pool` (matched by title). */
export async function getDubEpisodes(pool: MediaCard[]): Promise<LatestEpisode[]> {
  const entries = await timetable();
  if (!entries.length) return [];
  const byTitle = new Map<string, MediaCard>();
  for (const m of pool) for (const t of [m.title.english, m.title.romaji, m.title.native]) if (norm(t)) byTitle.set(norm(t), m);
  const now = Date.now();
  const out: LatestEpisode[] = [];
  const seen = new Set<string>();
  for (const e of entries) {
    const id = `${e.english ?? e.romaji ?? e.title}|${e.episodeNumber}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const at = Date.parse(e.episodeDate);
    if (!Number.isFinite(at) || at > now) continue;
    const media = [e.english, e.romaji, e.native, e.title].map((t) => byTitle.get(norm(t))).find(Boolean);
    if (media) out.push({ media, episode: e.episodeNumber, airingAt: Math.floor(at / 1000) });
  }
  return out.sort((a, b) => b.airingAt - a.airingAt);
}
