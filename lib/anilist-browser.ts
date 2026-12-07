// AniList requests made straight from the visitor's browser.
//
// The site's server-side AniList traffic has to go through one proxy IP (Workers' egress is
// blocked), and AniList allows that one IP only 30 requests a minute. A shared IP is used up
// by a single person typing into the search box, so the search box and the search / trending
// pages fall back to asking AniList from the visitor's own connection instead: same public
// API, open to browsers (CORS `*`), and each visitor gets their own 30 a minute.
//
// Nothing secret is sent here, and the query is exactly the one the server would run.

import {
  seasonalRequest,
  searchAnimeRequest,
  searchOrder,
  type MediaCard,
  type MediaTitle,
  type QuickHit,
  type SearchParams,
} from "./anilist";

const ENDPOINT = "https://graphql.anilist.co";

/** AniList couldn't be reached, was busy, or didn't like the query. */
export class AniListUnavailable extends Error {
  constructor(message = "AniList is unavailable") {
    super(message);
    this.name = "AniListUnavailable";
  }
}

type GqlAnswer<T> = { data?: T; errors?: { message?: string }[] };

/** One GraphQL request, with a hard timeout so a stalled request doesn't hang the UI. */
async function gql<T>(query: string, variables: Record<string, unknown>, timeoutMs: number): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ query, variables }),
      signal: ctrl.signal,
      cache: "no-store",
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });
    const json = (await res.json().catch(() => null)) as GqlAnswer<T> | null;
    if (!res.ok || !json?.data || json.errors?.length) {
      throw new AniListUnavailable(json?.errors?.[0]?.message || `AniList answered ${res.status}`);
    }
    return json.data;
  } catch (e) {
    if (e instanceof AniListUnavailable) throw e;
    throw new AniListUnavailable(e instanceof Error ? e.message.slice(0, 120) : String(e));
  } finally {
    clearTimeout(timer);
  }
}

type SuggestionRaw = {
  id: number;
  type: "ANIME" | "MANGA";
  title: MediaTitle;
  format: string | null;
  countryOfOrigin?: string | null;
  startDate: { year: number | null };
  coverImage: { medium: string | null };
  episodes?: number | null;
  chapters?: number | null;
  averageScore?: number | null;
  status?: string | null;
};

const SUGGESTIONS = `query ($s: String, $type: MediaType, $sort: [MediaSort]) {
  Page(perPage: 8) {
    media(search: $s, type: $type, isAdult: false, sort: $sort) {
      id type format countryOfOrigin title { romaji english native userPreferred } startDate { year }
      coverImage { medium } episodes chapters averageScore status
    }
  }
}`;

/** Matches for the search box, most popular first, asked of AniList from this browser. */
export async function browserSuggestions(term: string, type: "anime" | "manga"): Promise<QuickHit[]> {
  const data = await gql<{ Page: { media: SuggestionRaw[] } }>(
    SUGGESTIONS,
    { s: term, type: type === "manga" ? "MANGA" : "ANIME", sort: ["POPULARITY_DESC"] },
    8_000,
  );
  return data.Page.media.map((m) => ({
    id: m.id,
    type: m.type,
    title: m.title.english || m.title.userPreferred || m.title.romaji || m.title.native || "Untitled",
    format: m.format,
    countryOfOrigin: m.countryOfOrigin ?? null,
    year: m.startDate.year,
    cover: m.coverImage.medium,
    episodes: m.episodes ?? null,
    chapters: m.chapters ?? null,
    score: m.averageScore ?? null,
    status: m.status ?? null,
  }));
}

/** A search results page, asked of AniList from this browser (the server's proxy is busy). */
export async function browserSearch(p: SearchParams): Promise<{ media: MediaCard[]; hasNextPage: boolean }> {
  const request = searchAnimeRequest(p);
  const data = await gql<{ Page: { pageInfo: { hasNextPage: boolean }; media: MediaCard[] } }>(
    request.query,
    request.variables,
    12_000,
  );
  return { media: searchOrder(data.Page.media, p), hasNextPage: data.Page.pageInfo.hasNextPage };
}

/** One page of a season, asked of AniList from this browser (the server's proxy is busy). */
export async function browserSeasonal(season: string, year: number, page: number) {
  const request = seasonalRequest(season, year, page);
  const data = await gql<{ Page: { pageInfo: { hasNextPage: boolean }; media: (MediaCard & { description: string | null })[] } }>(
    request.query,
    request.variables,
    12_000,
  );
  return data.Page;
}
