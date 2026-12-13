// Thin client for the public AniList GraphQL API (https://docs.anilist.co).
// Used from server components only, so responses are cached by Next.js.

import { anilistQuery } from "./anilist-cache";

export type MediaTitle = {
  romaji: string | null;
  english: string | null;
  native: string | null;
  userPreferred: string | null;
};

export type MediaCard = {
  id: number;
  title: MediaTitle;
  coverImage: { extraLarge: string | null; large: string | null; color: string | null };
  bannerImage: string | null;
  format: string | null;
  status: string | null;
  episodes: number | null;
  /** Manga only. */
  chapters?: number | null;
  /** "ANIME" or "MANGA". */
  type?: string | null;
  /** "JP", "KR", "CN", "TW"…: tells manga from manhwa and manhua, which AniList all files as MANGA. */
  countryOfOrigin?: string | null;
  averageScore: number | null;
  seasonYear: number | null;
  genres: string[];
  description?: string | null;
  nextAiringEpisode: { episode: number; airingAt: number } | null;
};

export type ExternalLink = { url: string; site: string; type: string | null; icon: string | null; color: string | null };

export type MediaDetail = MediaCard & {
  idMal?: number | null;
  volumes?: number | null;
  duration: number | null;
  season: string | null;
  popularity: number | null;
  source: string | null;
  startDate: { year: number | null; month: number | null; day: number | null };
  trailer: { id: string; site: string } | null;
  studios: { nodes: { name: string }[] };
  /** Every studio and producer (`studios` is the main ones only). */
  allStudios?: { nodes: { name: string }[] };
  tags?: { name: string; rank: number | null; isMediaSpoiler: boolean; isGeneralSpoiler: boolean }[];
  staff?: { edges: { role: string; node: { name: { full: string } } }[] };
  synonyms?: string[];
  externalLinks: ExternalLink[];
  streamingEpisodes: { title: string; thumbnail: string; url: string; site: string }[];
  characters: {
    edges: { role: string; node: { name: { full: string }; image: { medium: string | null } } }[];
  };
  relations: { edges: { relationType: string; node: MediaCard & { type: string } }[] };
  recommendations: { nodes: { mediaRecommendation: MediaCard | null }[] };
};

export type AiringItem = { id: number; airingAt: number; episode: number; media: MediaCard };

const CARD_FIELDS = `
  id
  title { romaji english native userPreferred }
  coverImage { extraLarge large color }
  bannerImage
  type
  format
  countryOfOrigin
  status
  episodes
  chapters
  averageScore
  seasonYear
  genres
  nextAiringEpisode { episode airingAt }
`;

/** An AniList query, cached; `key` names the cache entry for queries whose variables change over time. */
export async function query<T>(gql: string, variables: Record<string, unknown> = {}, revalidate = 3600, key?: string): Promise<T> {
  return anilistQuery<T>({ query: gql, variables }, { ttl: revalidate, key });
}

export function titleOf(t: MediaTitle): string {
  return t.english || t.userPreferred || t.romaji || t.native || "Untitled";
}

export function currentSeason(date = new Date()): { season: string; year: number } {
  const m = date.getMonth();
  const season = m < 3 ? "WINTER" : m < 6 ? "SPRING" : m < 9 ? "SUMMER" : "FALL";
  return { season, year: date.getFullYear() };
}

function nextSeason(date = new Date()) {
  const order = ["WINTER", "SPRING", "SUMMER", "FALL"];
  const { season, year } = currentSeason(date);
  const i = order.indexOf(season);
  return i === 3 ? { season: "WINTER", year: year + 1 } : { season: order[i + 1], year };
}

/** Episodes that have actually aired (or the full count for finished shows). */
export function airedEpisodes(m: Pick<MediaCard, "episodes" | "nextAiringEpisode" | "status">): number {
  if (m.nextAiringEpisode) return Math.max(0, m.nextAiringEpisode.episode - 1);
  if (m.status === "NOT_YET_RELEASED") return 0;
  return m.episodes ?? 0;
}

export type LatestEpisode = { episode: number; airingAt: number; media: MediaCard };

export async function getHome() {
  const now = currentSeason();
  const next = nextSeason();
  // Rounded to 15 minutes so the cached response is reused.
  const nowTs = Math.floor(Date.now() / 1000 / 900) * 900;
  type Page = { media: MediaCard[] };
  const data = await query<{
    trending: Page;
    season: Page;
    upcoming: Page;
    top: Page;
    popular: Page;
    airing: Page;
    soon: Page;
    latest: { airingSchedules: (LatestEpisode & { media: MediaCard & { isAdult: boolean; popularity: number } })[] };
    latest2: { airingSchedules: (LatestEpisode & { media: MediaCard & { isAdult: boolean; popularity: number } })[] };
    latest3: { airingSchedules: (LatestEpisode & { media: MediaCard & { isAdult: boolean; popularity: number } })[] };
    latest4: { airingSchedules: (LatestEpisode & { media: MediaCard & { isAdult: boolean; popularity: number } })[] };
    latest5: { airingSchedules: (LatestEpisode & { media: MediaCard & { isAdult: boolean; popularity: number } })[] };
  }>(
    `query ($season: MediaSeason, $year: Int, $nSeason: MediaSeason, $nYear: Int, $since: Int, $now: Int) {
      trending: Page(perPage: 20) { media(type: ANIME, sort: TRENDING_DESC, isAdult: false) { ${CARD_FIELDS} description(asHtml: false) } }
      season: Page(perPage: 20) { media(type: ANIME, season: $season, seasonYear: $year, sort: POPULARITY_DESC, isAdult: false) { ${CARD_FIELDS} } }
      upcoming: Page(perPage: 20) { media(type: ANIME, season: $nSeason, seasonYear: $nYear, sort: POPULARITY_DESC, isAdult: false) { ${CARD_FIELDS} } }
      top: Page(perPage: 20) { media(type: ANIME, sort: SCORE_DESC, isAdult: false) { ${CARD_FIELDS} } }
      popular: Page(perPage: 20) { media(type: ANIME, sort: POPULARITY_DESC, isAdult: false) { ${CARD_FIELDS} } }
      airing: Page(perPage: 10) { media(type: ANIME, status: RELEASING, sort: TRENDING_DESC, isAdult: false) { ${CARD_FIELDS} } }
      soon: Page(perPage: 10) { media(type: ANIME, status: NOT_YET_RELEASED, sort: POPULARITY_DESC, isAdult: false) { ${CARD_FIELDS} } }
      latest: Page(page: 1, perPage: 50) {
        airingSchedules(airingAt_greater: $since, airingAt_lesser: $now, sort: TIME_DESC) {
          episode airingAt media { ${CARD_FIELDS} isAdult popularity }
        }
      }
      latest2: Page(page: 2, perPage: 50) {
        airingSchedules(airingAt_greater: $since, airingAt_lesser: $now, sort: TIME_DESC) {
          episode airingAt media { ${CARD_FIELDS} isAdult popularity }
        }
      }
      latest3: Page(page: 3, perPage: 50) {
        airingSchedules(airingAt_greater: $since, airingAt_lesser: $now, sort: TIME_DESC) {
          episode airingAt media { ${CARD_FIELDS} isAdult popularity }
        }
      }
      latest4: Page(page: 4, perPage: 50) {
        airingSchedules(airingAt_greater: $since, airingAt_lesser: $now, sort: TIME_DESC) {
          episode airingAt media { ${CARD_FIELDS} isAdult popularity }
        }
      }
      latest5: Page(page: 5, perPage: 50) {
        airingSchedules(airingAt_greater: $since, airingAt_lesser: $now, sort: TIME_DESC) {
          episode airingAt media { ${CARD_FIELDS} isAdult popularity }
        }
      }
    }`,
    {
      season: now.season,
      year: now.year,
      nSeason: next.season,
      nYear: next.year,
      since: nowTs - 14 * 86400,
      now: nowTs,
    },
    900,
    "home:v2",
  );

  // One entry per show (its newest episode), skipping adult and very obscure titles.
  const seen = new Set<number>();
  const latest: LatestEpisode[] = [];
  for (const s of [data.latest, data.latest2, data.latest3, data.latest4, data.latest5].flatMap((p) => p.airingSchedules)) {
    if (s.media.isAdult || s.media.popularity < 2000 || seen.has(s.media.id)) continue;
    seen.add(s.media.id);
    latest.push(s);
  }

  return {
    trending: data.trending.media,
    season: data.season.media,
    upcoming: data.upcoming.media,
    top: data.top.media,
    popular: data.popular.media,
    topAiring: data.airing.media,
    upcomingSoon: data.soon.media,
    latest,
    seasonLabel: `${now.season.toLowerCase()} ${now.year}`,
  };
}

export const MANGA_FORMATS = ["MANGA", "NOVEL", "ONE_SHOT"];

/** Cards for a set of AniList ids (any type), in the order given. */
export async function getMediaByIds(ids: number[]): Promise<MediaCard[]> {
  const out = new Map<number, MediaCard>();
  for (let i = 0; i < ids.length; i += 50) {
    const data = await query<{ Page: { media: (MediaCard & { isAdult: boolean })[] } }>(
      `query ($ids: [Int]) { Page(perPage: 50) { media(id_in: $ids) { ${CARD_FIELDS} isAdult } } }`,
      { ids: ids.slice(i, i + 50) },
      600,
    );
    for (const m of data.Page.media) if (!m.isAdult) out.set(m.id, m);
  }
  return ids.map((id) => out.get(id)).filter((m): m is MediaCard => !!m);
}

/** The top AniList anime for each title (null where none), in one request, cached a day. */
export async function animeByTitles(titles: string[]): Promise<(MediaCard | null)[]> {
  if (!titles.length) return [];
  const vars = Object.fromEntries(titles.map((t, i) => [`t${i}`, t]));
  const data = await query<Record<string, MediaCard | null>>(
    `query (${titles.map((_, i) => `$t${i}: String`).join(", ")}) { ${titles.map((_, i) => `a${i}: Media(search: $t${i}, type: ANIME, isAdult: false, sort: SEARCH_MATCH) { ${CARD_FIELDS} }`).join(" ")} }`,
    vars,
    86400,
  );
  return titles.map((_, i) => data[`a${i}`] ?? null);
}

/**
 * The closest few AniList manga for a title, with every name they go by. One title per
 * request so each is cached on its own for a week: AniList counts every search against
 * its per-minute limit, so only titles not seen before should cost anything.
 */
export async function searchMangaTitle(title: string): Promise<{ id: number; names: string[] }[]> {
  type Hit = { id: number; title: Omit<MediaTitle, "userPreferred">; synonyms: string[] };
  const data = await query<{ Page: { media: Hit[] } }>(
    `query ($s: String) { Page(perPage: 3) { media(search: $s, type: MANGA) { id title { romaji english native } synonyms } } }`,
    { s: title },
    604800,
  );
  return data.Page.media.map((m) => ({
    id: m.id,
    names: [m.title.romaji, m.title.english, m.title.native, ...(m.synonyms ?? [])].filter((n): n is string => !!n),
  }));
}

export type RecommendedFrom = {
  id: number;
  recommendations: { nodes: { rating: number; mediaRecommendation: (QuickHitRaw & { averageScore: number | null; isAdult: boolean }) | null }[] };
};
type QuickHitRaw = {
  id: number;
  type: MediaType;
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

/** AniList users' recommendations for each of these titles, best rated first. */
export async function getRecommendations(ids: number[]): Promise<RecommendedFrom[]> {
  const data = await query<{ Page: { media: RecommendedFrom[] } }>(
    `query ($ids: [Int]) { Page(perPage: 25) { media(id_in: $ids) { id
      recommendations(sort: RATING_DESC, perPage: 15) { nodes { rating mediaRecommendation {
        id type format countryOfOrigin isAdult averageScore title { romaji english native userPreferred } startDate { year } coverImage { medium } } } } } } }`,
    { ids: [...ids].sort((a, b) => a - b) },
    86400,
  );
  return data.Page.media;
}

/** Well-liked titles to fall back on when there's nothing to go on yet (page 2, 3… go further down). */
export async function getPopularPicks(type: MediaType, page = 1): Promise<QuickHit[]> {
  const data = await query<{ Page: { media: QuickHitRaw[] } }>(
    `query ($type: MediaType, $page: Int) { Page(page: $page, perPage: 50) { media(type: $type, isAdult: false, sort: POPULARITY_DESC, averageScore_greater: 72) {
      id type format countryOfOrigin title { romaji english native userPreferred } startDate { year } coverImage { medium } } } }`,
    { type, page },
    3600,
  );
  return data.Page.media.map(toQuickHit);
}

export const toQuickHit = (m: QuickHitRaw): QuickHit => ({
  id: m.id,
  type: m.type,
  title: titleOf(m.title),
  format: m.format,
  countryOfOrigin: m.countryOfOrigin ?? null,
  year: m.startDate.year,
  cover: m.coverImage.medium,
  episodes: m.episodes ?? null,
  chapters: m.chapters ?? null,
  score: m.averageScore ?? null,
  status: m.status ?? null,
});

export type QuickHit = {
  id: number;
  type: MediaType;
  title: string;
  format: string | null;
  countryOfOrigin?: string | null;
  year: number | null;
  cover: string | null;
  episodes?: number | null;
  chapters?: number | null;
  /** Average score, 0–100. */
  score?: number | null;
  status?: string | null;
};

/**
 * Matches for the search box as you type. With a type, only that type, most popular first
 * (so a show's seasons line up); without one, anime and manga together by best match.
 */
export async function quickSearch(search: string, type?: MediaType): Promise<QuickHit[]> {
  const data = await query<{ Page: { media: QuickHitRaw[] } }>(
    `query ($s: String, $type: MediaType, $sort: [MediaSort]) { Page(perPage: 8) { media(search: $s, type: $type, isAdult: false, sort: $sort) {
      id type format countryOfOrigin title { romaji english native userPreferred } startDate { year } coverImage { medium }
      episodes chapters averageScore status } } }`,
    { s: search, type, sort: type ? ["POPULARITY_DESC"] : ["SEARCH_MATCH"] },
    86400,
  );
  return data.Page.media.map(toQuickHit);
}

/** Rows for the manga home page. */
export async function getMangaHome() {
  type Page = { media: (MediaCard & { description?: string | null })[] };
  const data = await query<{ trending: Page; releasing: Page; fresh: Page; popular: Page; top: Page }>(
    `query {
      trending: Page(perPage: 20) { media(type: MANGA, sort: TRENDING_DESC, isAdult: false) { ${CARD_FIELDS} description(asHtml: false) } }
      releasing: Page(perPage: 20) { media(type: MANGA, status: RELEASING, sort: POPULARITY_DESC, isAdult: false) { ${CARD_FIELDS} } }
      fresh: Page(perPage: 20) { media(type: MANGA, status: RELEASING, sort: START_DATE_DESC, isAdult: false) { ${CARD_FIELDS} } }
      popular: Page(perPage: 20) { media(type: MANGA, sort: POPULARITY_DESC, isAdult: false) { ${CARD_FIELDS} } }
      top: Page(perPage: 20) { media(type: MANGA, sort: SCORE_DESC, isAdult: false) { ${CARD_FIELDS} } }
    }`,
    {},
    1800,
  );
  return {
    trending: data.trending.media,
    releasing: data.releasing.media,
    fresh: data.fresh.media,
    popular: data.popular.media,
    top: data.top.media,
  };
}

/** The seasonal query, shared by the server page and its in-browser fallback. */
export function seasonalRequest(season: string, year: number, page = 1) {
  return {
    query: `query ($season: MediaSeason, $year: Int, $page: Int) {
      Page(page: $page, perPage: 30) {
        pageInfo { hasNextPage }
        media(type: ANIME, season: $season, seasonYear: $year, sort: [TRENDING_DESC, POPULARITY_DESC], isAdult: false) {
          ${CARD_FIELDS} description(asHtml: false)
        }
      }
    }`,
    variables: { season, year, page } as Record<string, unknown>,
  };
}

export async function getSeasonal(season: string, year: number, page = 1) {
  const request = seasonalRequest(season, year, page);
  const data = await query<{ Page: { pageInfo: { hasNextPage: boolean }; media: (MediaCard & { description: string | null })[] } }>(
    request.query,
    request.variables,
    1800,
  );
  return data.Page;
}

export type SearchParams = {
  type?: MediaType;
  search?: string;
  genres?: string[];
  tags?: string[];
  formats?: string[];
  status?: string;
  year?: number;
  season?: string;
  source?: string;
  country?: string;
  /** Minimum average score, 0–100. */
  minScore?: number;
  /** Maximum average score, 0–100. */
  maxScore?: number;
  /** First and last release year (the year it started), either may be left out. */
  yearFrom?: number;
  yearTo?: number;
  /** Manga only: at most this many chapters. */
  maxChapters?: number;
  /** Manga only: at least this many chapters. */
  minChapters?: number;
  /** Manga only: list the adult (18+) titles instead of hiding them (the Adult genre; see ADULT_GENRE). */
  adult?: boolean;
  sort?: string;
  page?: number;
};

/**
 * Extra manga "formats" for the search filter. AniList files Korean and Chinese comics as
 * MANGA, so these become MANGA plus a country of origin.
 */
export const COMIC_FORMATS = ["MANHWA", "MANHUA"];
const COMIC_COUNTRY: Record<string, string> = { MANHWA: "KR", MANHUA: "CN" };

/** The real AniList formats and country for a format filter that may include Manhwa / Manhua. */
function comicFormats(formats: string[] = [], country?: string): { formats: string[]; country?: string } {
  const comics = formats.filter((f) => f in COMIC_COUNTRY);
  if (!comics.length) return { formats, country };
  const real = formats.filter((f) => !(f in COMIC_COUNTRY));
  // AniList takes one country, so only "just Manhwa" or "just Manhua" can narrow it down;
  // with plain Manga ticked too, every comic is wanted anyway.
  const narrow = comics.length === 1 && !real.includes("MANGA") && !country ? COMIC_COUNTRY[comics[0]] : country;
  return { formats: real.includes("MANGA") ? real : [...real, "MANGA"], country: narrow };
}

export const SEARCH_PER_PAGE = 28;

/** The search filters kept in the URL (besides q / type / page). */
export const SEARCH_FILTER_KEYS = ["genres", "tags", "formats", "status", "yearFrom", "yearTo", "sort", "source", "country", "score", "season", "chapters", "scoreMax", "chaptersMax"];

/** Picking this genre in a manga search lists the adult (18+) titles, which stay hidden otherwise. */
export const ADULT_GENRE = "Adult";

/** The search query and its variables, shared by the server page and its in-browser fallback. */
export function searchAnimeRequest(p: SearchParams) {
  const sort = p.sort || (p.search ? "SEARCH_MATCH" : "POPULARITY_DESC");
  const fc = comicFormats(p.formats, p.country);
  return {
    query: `query ($type: MediaType, $search: String, $genres: [String], $tags: [String], $formats: [MediaFormat], $status: MediaStatus,
            $year: Int, $yearLike: String, $season: MediaSeason, $source: MediaSource, $country: CountryCode, $minScore: Int, $maxScore: Int,
            $startGt: FuzzyDateInt, $startLt: FuzzyDateInt, $chaptersLt: Int, $minChapters: Int, $adult: Boolean, $sort: [MediaSort], $page: Int, $perPage: Int) {
      Page(page: $page, perPage: $perPage) {
        pageInfo { hasNextPage currentPage total }
        media(type: $type, search: $search, genre_in: $genres, tag_in: $tags, format_in: $formats, status: $status,
              seasonYear: $year, startDate_like: $yearLike, season: $season, source: $source, countryOfOrigin: $country,
              averageScore_greater: $minScore, averageScore_lesser: $maxScore, startDate_greater: $startGt, startDate_lesser: $startLt, chapters_lesser: $chaptersLt, chapters_greater: $minChapters, sort: $sort, isAdult: $adult) { ${CARD_FIELDS} startDate { year month day } }
      }
    }`,
    variables: {
      type: p.type ?? "ANIME",
      search: p.search || undefined,
      // "Adult" isn't an AniList genre: it only switches the search to adult titles.
      genres: p.genres?.filter((g) => g !== ADULT_GENRE).length ? p.genres.filter((g) => g !== ADULT_GENRE) : undefined,
      tags: p.tags?.length ? p.tags : undefined,
      formats: fc.formats.length ? fc.formats : undefined,
      status: p.status || undefined,
      year: p.type === "MANGA" ? undefined : p.year || undefined,
      yearLike: p.type === "MANGA" && p.year ? `${p.year}%` : undefined,
      season: p.season || undefined,
      source: p.source || undefined,
      country: fc.country || undefined,
      minScore: p.minScore || undefined,
      // averageScore_lesser is "below", so one more than the chosen top.
      maxScore: p.maxScore && p.maxScore < 100 ? p.maxScore + 1 : undefined,
      // The year range is "after Dec 31 of the year before" and "before Jan 1 of the year after".
      startGt: p.yearFrom ? (p.yearFrom - 1) * 10000 + 1231 : undefined,
      startLt: p.yearTo ? (p.yearTo + 1) * 10000 + 101 : undefined,
      chaptersLt: p.maxChapters ? p.maxChapters + 1 : undefined,
      // chapters_greater is "more than", so one less than the minimum.
      minChapters: p.minChapters ? p.minChapters - 1 : undefined,
      adult: !!p.adult,
      sort: [sort],
      page: p.page || 1,
      perPage: SEARCH_PER_PAGE,
    } as Record<string, unknown>,
  };
}

/**
 * A text search with no sort picked: AniList chooses the matches, listed in the order they
 * came out, so a franchise reads Season 1, 2, 3… with its specials and movies in between.
 */
export function searchOrder(media: MediaCard[], p: Pick<SearchParams, "search" | "sort">) {
  if (!p.search || p.sort) return media;
  const at = (m: MediaCard & { startDate?: { year: number | null; month: number | null; day: number | null } }) => {
    const d = m.startDate;
    return d?.year ? d.year * 10000 + (d.month ?? 12) * 100 + (d.day ?? 31) : Infinity;
  };
  return [...media].sort((a, b) => at(a) - at(b));
}

export async function searchAnime(p: SearchParams) {
  const request = searchAnimeRequest(p);
  const data = await query<{ Page: { pageInfo: { hasNextPage: boolean; currentPage: number; total?: number }; media: MediaCard[] } }>(
    request.query,
    request.variables,
    600,
  );
  return { ...data.Page, media: searchOrder(data.Page.media, p) };
}

export type PersonCard = { id: number; name: string; native: string | null; image: string | null; favourites: number; sub: string | null };

/** Characters or staff by name (or the most favourited when there's no search). */
export async function searchPeople(kind: "characters" | "staff", search: string | undefined, page = 1) {
  const sort = search ? "[SEARCH_MATCH, FAVOURITES_DESC]" : "[FAVOURITES_DESC]";
  const fields =
    kind === "characters"
      ? `characters(search: $search, sort: ${sort}) { id name { full native } image { large } favourites media(perPage: 1, sort: POPULARITY_DESC) { nodes { title { romaji english native userPreferred } } } }`
      : `staff(search: $search, sort: ${sort}) { id name { full native } image { large } favourites primaryOccupations }`;
  type Raw = {
    id: number;
    name: { full: string; native: string | null };
    image: { large: string | null };
    favourites: number;
    media?: { nodes: { title: MediaTitle }[] };
    primaryOccupations?: string[];
  };
  const data = await query<{ Page: { pageInfo: { hasNextPage: boolean }; characters?: Raw[]; staff?: Raw[] } }>(
    `query ($search: String, $page: Int, $perPage: Int) {
      Page(page: $page, perPage: $perPage) { pageInfo { hasNextPage } ${fields} }
    }`,
    { search: search || undefined, page, perPage: SEARCH_PER_PAGE },
    3600,
  );
  const people: PersonCard[] = (data.Page[kind] ?? []).map((r) => ({
    id: r.id,
    name: r.name.full,
    native: r.name.native,
    image: r.image.large,
    favourites: r.favourites,
    sub: r.media?.nodes[0] ? titleOf(r.media.nodes[0].title) : (r.primaryOccupations?.[0] ?? null),
  }));
  return { pageInfo: data.Page.pageInfo, people };
}

/** AniList's tag list (non-adult), for the search filters. */
export async function getTags(): Promise<{ name: string; category: string }[]> {
  const data = await query<{ MediaTagCollection: { name: string; category: string; isAdult: boolean }[] }>(
    `query { MediaTagCollection { name category isAdult } }`,
    {},
    86400,
  );
  return data.MediaTagCollection.filter((t) => !t.isAdult)
    .map(({ name, category }) => ({ name, category }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export const SOURCES = [
  "ORIGINAL", "MANGA", "LIGHT_NOVEL", "VISUAL_NOVEL", "VIDEO_GAME", "NOVEL", "WEB_NOVEL", "DOUJINSHI", "ANIME", "OTHER",
];
export const COUNTRIES: [string, string][] = [
  ["JP", "Japan"],
  ["KR", "South Korea"],
  ["CN", "China"],
  ["TW", "Taiwan"],
  ["US", "United States"],
  ["FR", "France"],
];

export type MediaType = "ANIME" | "MANGA";

export function getAnime(id: number) {
  return getMedia(id, "ANIME");
}

export function getManga(id: number) {
  return getMedia(id, "MANGA");
}

/** One page of the anime (or manga) a character appears in, most popular first, plus the character's name. */
export async function characterMedia(id: number, type: MediaType, page = 1) {
  const data = await query<{
    Character: { name: { full: string }; media: { pageInfo: { hasNextPage: boolean }; nodes: (MediaCard & { isAdult: boolean })[] } } | null;
  }>(
    `query ($id: Int, $type: MediaType, $page: Int, $perPage: Int) { Character(id: $id) { name { full }
      media(type: $type, sort: POPULARITY_DESC, page: $page, perPage: $perPage) { pageInfo { hasNextPage } nodes { ${CARD_FIELDS} isAdult } } } }`,
    { id, type, page, perPage: SEARCH_PER_PAGE },
    86400,
  );
  const c = data.Character;
  return {
    name: c?.name.full ?? null,
    pageInfo: { hasNextPage: c?.media.pageInfo.hasNextPage ?? false },
    media: (c?.media.nodes ?? []).filter((m) => !m.isAdult) as MediaCard[],
  };
}

/** Where a show or manga lives on this site. */
export function mediaHref(m: { id: number; type?: string | null }) {
  return m.type === "MANGA" ? `/manga/${m.id}` : `/anime/${m.id}`;
}

async function getMedia(id: number, type: MediaType): Promise<MediaDetail | null> {
  const data = await query<{ Media: MediaDetail | null }>(
    `query ($id: Int, $type: MediaType) {
      Media(id: $id, type: $type) {
        ${CARD_FIELDS}
        idMal
        volumes
        description(asHtml: false)
        duration
        season
        popularity
        source
        startDate { year month day }
        trailer { id site }
        studios(isMain: true) { nodes { name } }
        allStudios: studios { nodes { name } }
        tags { name rank isMediaSpoiler isGeneralSpoiler }
        staff(perPage: 8, sort: [RELEVANCE]) { edges { role node { name { full } } } }
        synonyms
        countryOfOrigin
        externalLinks { url site type icon color }
        streamingEpisodes { title thumbnail url site }
        characters(perPage: 12, sort: [ROLE, RELEVANCE]) { edges { role node { name { full } image { medium } } } }
        relations { edges { relationType node { ${CARD_FIELDS} type } } }
        recommendations(perPage: 14, sort: RATING_DESC) { nodes { mediaRecommendation { ${CARD_FIELDS} } } }
      }
    }`,
    { id, type },
    3600,
  ).catch((e: Error) => {
    if (/not found/i.test(e.message)) return { Media: null };
    throw e;
  });
  return data.Media;
}

export async function getSchedule(days = 7): Promise<AiringItem[]> {
  // Rounded to 15 minutes so the cached answer is reused (an exact time makes every query new).
  const start = Math.floor(Date.now() / 1000 / 900) * 900 - 60 * 60 * 6;
  const end = start + days * 86400;
  const items: AiringItem[] = [];
  for (let page = 1; page <= 4; page++) {
    const data = await query<{ Page: { pageInfo: { hasNextPage: boolean }; airingSchedules: AiringItem[] } }>(
      `query ($start: Int, $end: Int, $page: Int) {
        Page(page: $page, perPage: 50) {
          pageInfo { hasNextPage }
          airingSchedules(airingAt_greater: $start, airingAt_lesser: $end, sort: TIME) {
            id airingAt episode
            media { ${CARD_FIELDS} isAdult }
          }
        }
      }`,
      { start, end, page },
      900,
      `schedule:v1:${days}:${page}`,
    );
    items.push(...data.Page.airingSchedules.filter((s) => !(s.media as MediaCard & { isAdult?: boolean }).isAdult));
    if (!data.Page.pageInfo.hasNextPage) break;
  }
  return items;
}

export const GENRES = [
  "Action", "Adventure", "Comedy", "Drama", "Ecchi", "Fantasy", "Horror", "Mahou Shoujo", "Mecha",
  "Music", "Mystery", "Psychological", "Romance", "Sci-Fi", "Slice of Life", "Sports", "Supernatural", "Thriller",
];

export const FORMATS = ["TV", "TV_SHORT", "MOVIE", "SPECIAL", "OVA", "ONA"];

/** AniList descriptions contain a little HTML; turn them into plain text. */
/** Drops a trailing credit line: "(Source: VIZ Media)", "[Source: Crunchyroll]", "[Written by MAL Rewrite]". */
export function withoutCredit(text: string): string {
  return text.replace(/\s*[(\[]\s*(?:source|written by|description by)[^)\]]*[)\]]\s*$/i, "").trim();
}

export function plainText(html: string | null | undefined): string {
  if (!html) return "";
  return withoutCredit(html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\n{3,}/g, "\n\n")
    .trim());
}

/** CSS class for the coloured airing-status dot: green airing, blue finished, amber upcoming. */
export function statusDot(status: string | null | undefined): string {
  return status === "RELEASING" ? "dot--airing" : status === "NOT_YET_RELEASED" ? "dot--upcoming" : "dot--finished";
}

/** The format to show: AniList's, except comics are called by where they're from (Korea → Manhwa, China / Taiwan → Manhua). */
export function formatLabel(m: { format?: string | null; countryOfOrigin?: string | null }): string {
  if (m.format === "MANGA" && m.countryOfOrigin === "KR") return "Manhwa";
  if (m.format === "MANGA" && (m.countryOfOrigin === "CN" || m.countryOfOrigin === "TW")) return "Manhua";
  return prettyEnum(m.format);
}

export function prettyEnum(v: string | null | undefined): string {
  if (!v) return "";
  if (v === "TV" || v === "OVA" || v === "ONA") return v;
  return v
    .toLowerCase()
    .split("_")
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(" ");
}

export type ChainEntry = MediaCard & { startDate: { year: number | null; month: number | null; day: number | null } | null };

/**
 * Every entry of a franchise reachable through prequels and sequels (not just the direct
 * neighbours), in release order. Walks a few hops at a time, asking for all the new ids of a
 * hop in one request, and caches each for a day.
 */
export async function getSeasonChain(start: { id: number; relations: MediaDetail["relations"] }): Promise<ChainEntry[]> {
  const seen = new Map<number, ChainEntry>();
  const linked = (edges: MediaDetail["relations"]["edges"]) =>
    edges.filter((e) => e.node.type === "ANIME" && (e.relationType === "PREQUEL" || e.relationType === "SEQUEL")).map((e) => e.node.id);
  let frontier = [start.id, ...linked(start.relations.edges)];
  for (let hop = 0; hop < 8 && frontier.length && seen.size < 40; hop++) {
    const data = await query<{ Page: { media: (ChainEntry & { relations: MediaDetail["relations"] })[] } }>(
      `query ($ids: [Int]) { Page(perPage: 50) { media(id_in: $ids, type: ANIME) {
        ${CARD_FIELDS} startDate { year month day } relations { edges { relationType node { id type } } }
      } } }`,
      { ids: frontier },
      86400,
    ).catch(() => null);
    if (!data) break;
    const next = new Set<number>();
    for (const { relations, ...m } of data.Page.media) {
      seen.set(m.id, m);
      for (const id of linked(relations.edges)) next.add(id);
    }
    frontier = [...next].filter((id) => !seen.has(id) && !frontier.includes(id));
  }
  const date = (m: ChainEntry) => (m.startDate?.year ?? 9999) * 10000 + (m.startDate?.month ?? 12) * 100 + (m.startDate?.day ?? 31);
  return [...seen.values()].sort((a, b) => date(a) - date(b));
}
