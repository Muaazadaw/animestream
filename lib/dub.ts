// The dub release schedule (animeschedule.net's API; ANIMESCHEDULE_TOKEN is a Worker secret).
// AniList only knows when the Japanese episodes air, so the Dub tab of Latest Episodes is built
// from this: dub episodes that have aired, matched by title to the shows the home page already has.
// Server only.

import type { LatestEpisode, MediaCard } from "./anilist";
import { cached } from "./cache";

type Entry = { title?: string; romaji?: string; english?: string; native?: string; episodeDate: string; episodeNumber: number; airingStatus?: string };

const norm = (s?: string | null) => (s ?? "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** This week's dub timetable; empty without a token or when the API fails. Kept 15 minutes. */
function timetable(): Promise<Entry[]> {
  const token = process.env.ANIMESCHEDULE_TOKEN;
  if (!token) return Promise.resolve([]);
  return cached("dub:timetable:v1", { fresh: 900, keep: 86400, persist: (e) => e.length > 0 }, async () => {
    const res = await fetch("https://animeschedule.net/api/v3/timetables/dub", {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`animeschedule ${res.status}`);
    return (await res.json()) as Entry[];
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
  for (const e of entries) {
    const at = Date.parse(e.episodeDate);
    if (!Number.isFinite(at) || at > now) continue;
    const media = [e.english, e.romaji, e.native, e.title].map((t) => byTitle.get(norm(t))).find(Boolean);
    if (media) out.push({ media, episode: e.episodeNumber, airingAt: Math.floor(at / 1000) });
  }
  return out.sort((a, b) => b.airingAt - a.airingAt);
}
