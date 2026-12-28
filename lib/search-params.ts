// The search page's URL filters as AniList / external-source requests, shared by the page (first page)
// and /api/search/more (the pages that load as you scroll). Server only.

import type { MediaCard, SearchParams } from "./anilist";
import { BAKA_COUNTRY, BAKA_TYPE, type Browse } from "./manga/external";
import { nameKey } from "./manga/text";
import { ADULT_GENRE } from "./search-genres";

export type Sp = Record<string, string | undefined>;

const csv = (v?: string) => (v ? v.split(",").filter(Boolean) : []);
const num = (v?: string) => Number(v) || undefined;

/** Older links carried a single ?year=; it means that year to that year. */
function years(sp: Sp): { from?: number; to?: number } {
  const one = num(sp.year);
  return { from: num(sp.yearFrom) ?? one, to: num(sp.yearTo) ?? one };
}

export const isAdultSearch = (sp: Sp) => sp.type === "manga" && csv(sp.genres).includes(ADULT_GENRE);

/** The AniList request for page `page` of this search. */
export function requestParams(sp: Sp, page: number): SearchParams {
  const manga = sp.type === "manga";
  const y = years(sp);
  return {
    type: manga ? "MANGA" : "ANIME",
    search: sp.q,
    genres: csv(sp.genres),
    // Manga searches have themes among the genres instead of tags.
    tags: manga ? [] : csv(sp.tags),
    exclude: manga ? csv(sp.exclude) : [],
    match: manga ? sp.match : undefined,
    formats: csv(sp.formats),
    status: sp.status,
    yearFrom: y.from,
    yearTo: y.to,
    season: manga ? undefined : sp.season,
    source: sp.source,
    country: sp.country,
    minScore: num(sp.score),
    maxScore: num(sp.scoreMax),
    minChapters: manga ? num(sp.chapters) : undefined,
    maxChapters: manga ? num(sp.chaptersMax) : undefined,
    // Adult (18+) manga only appear when the Adult genre is picked.
    adult: isAdultSearch(sp),
    sort: sp.sort,
    page,
  };
}

/** Every name of AniList's results, for leaving the same titles out of the other sources' (see searchExternal). */
export const namesOf = (media: MediaCard[]) =>
  new Set(media.flatMap((m) => [m.title.english, m.title.romaji, m.title.native].flatMap((t) => (t ? nameKey(t, m.format === "NOVEL") : []))));

/** The same search for MangaBaka and the manga sites. */
export function browseOf(sp: Sp, page: number): Browse {
  const y = years(sp);
  return {
    q: sp.q,
    formats: csv(sp.formats),
    status: sp.status,
    genres: csv(sp.genres),
    exclude: csv(sp.exclude),
    country: sp.country,
    minScore: num(sp.score),
    maxScore: num(sp.scoreMax),
    yearFrom: y.from,
    yearTo: y.to,
    sort: sp.sort,
    page,
    adult: isAdultSearch(sp),
    novel: csv(sp.formats).includes("NOVEL"),
  };
}

/**
 * Whether other sources' titles are mixed into this manga search. Filters MangaBaka can't apply (source,
 * chapters, a country it has no type for, formats it has no type for, like One Shot, and "any of these genres") turn them off.
 */
export function externalEnabled(sp: Sp): boolean {
  if (csv(sp.formats).some((f) => !(f in BAKA_TYPE))) return false;
  if (sp.country && !(sp.country in BAKA_COUNTRY)) return false;
  if (sp.match === "or" && csv(sp.genres).filter((g) => g !== ADULT_GENRE).length > 1) return false;
  return sp.type === "manga" && !sp.character && !sp.source && !sp.chapters && !sp.chaptersMax;
}
