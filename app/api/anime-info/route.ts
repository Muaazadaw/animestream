import { NextResponse } from "next/server";
import { anilistQuery } from "@/lib/anilist-cache";
import type { MediaTitle } from "@/lib/anilist";

// POST /api/anime-info { ids: number[] }
// Details for many shows at once (for list cards and notifications): airing
// status, year, score, next episode, sequels, and episodes aired in the last week.

export type InfoRelation = {
  relationType: string;
  node: {
    id: number;
    type: string;
    title: MediaTitle;
    coverImage: { large: string | null };
    bannerImage: string | null;
    format: string | null;
    status: string | null;
    season: string | null;
    seasonYear: number | null;
    startDate: { year: number | null; month: number | null; day: number | null };
  };
};

export type AnimeInfo = {
  id: number;
  title: MediaTitle;
  coverImage: { large: string | null };
  bannerImage: string | null;
  format: string | null;
  countryOfOrigin?: string | null;
  status: string | null;
  episodes: number | null;
  /** Minutes per episode. */
  duration?: number | null;
  seasonYear: number | null;
  averageScore: number | null;
  /** Missing in answers cached before it was asked for. */
  genres?: string[] | null;
  nextAiringEpisode: { episode: number; airingAt: number } | null;
  relations: { edges: InfoRelation[] };
};

export type AiredEpisode = { mediaId: number; episode: number; airingAt: number };

export type AnimeInfoResponse = { media: Record<number, AnimeInfo>; aired: AiredEpisode[] };

const MAX_IDS = 300;
const TITLE = "title { romaji english native userPreferred }";

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { ids?: unknown };
  const ids = [...new Set((Array.isArray(body.ids) ? body.ids : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))]
    .slice(0, MAX_IDS);
  if (!ids.length) return NextResponse.json({ media: {}, aired: [] } satisfies AnimeInfoResponse);

  const now = Math.floor(Date.now() / 1000);
  const to = Math.ceil(now / 900) * 900;
  const from = to - 7 * 86400;

  const out: AnimeInfoResponse = { media: {}, aired: [] };
  const chunks = Array.from({ length: Math.ceil(ids.length / 50) }, (_, i) => ids.slice(i * 50, i * 50 + 50).sort((a, b) => a - b));
  const answers = await Promise.allSettled(
    chunks.map((chunk) =>
      anilistQuery<{ media: { media: AnimeInfo[] }; aired: { airingSchedules: AiredEpisode[] } }>({
        query: `query ($ids: [Int], $from: Int, $to: Int) {
          media: Page(perPage: 50) {
            media(id_in: $ids) {
              id ${TITLE} coverImage { large } bannerImage format countryOfOrigin status episodes duration seasonYear averageScore genres
              nextAiringEpisode { episode airingAt }
              relations { edges { relationType node {
                id type ${TITLE} coverImage { large } bannerImage format status season seasonYear startDate { year month day }
              } } }
            }
          }
          aired: Page(perPage: 50) {
            airingSchedules(mediaId_in: $ids, airingAt_greater: $from, airingAt_lesser: $to, sort: TIME_DESC) {
              mediaId episode airingAt
            }
          }
        }`,
        variables: { ids: chunk, from, to },
        // The time isn't part of the key: when AniList is busy, the last answer for these shows is still there to use.
      }, { ttl: 900, key: `info:v1:${chunk.join(",")}`, preferFresh: true }),
    ),
  );
  for (const a of answers) {
    if (a.status === "rejected") {
      console.error("[api/anime-info]", a.reason);
      continue;
    }
    for (const m of a.value.media.media) out.media[m.id] = m;
    out.aired.push(...a.value.aired.airingSchedules.filter((x) => x.airingAt <= now));
  }
  if (answers.every((a) => a.status === "rejected")) return NextResponse.json({ error: "AniList is unavailable" }, { status: 502 });
  return NextResponse.json(out);
}
