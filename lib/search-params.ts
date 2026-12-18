// The search page's URL filters as AniList / external-source requests, shared by the page (first page)
// and /api/search/more (the pages that load as you scroll). Server only.

import { ADULT_GENRE, type SearchParams } from "./anilist";
import { BAKA_COUNTRY, BAKA_TYPE, type Browse } from "./manga/external";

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
    tags: csv(sp.tags),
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

/** The same search for MangaBaka and the manga sites. */
export function browseOf(sp: Sp, page: number): Browse {
  const y = years(sp);
  return {
    q: sp.q,
    formats: csv(sp.formats),
    status: sp.status,
    genres: csv(sp.genres),
    tags: csv(sp.tags),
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
 * chapters, a country it has no type for, and formats it has no type for, like One Shot) turn them off.
 */
export function externalEnabled(sp: Sp): boolean {
  if (csv(sp.formats).some((f) => !(f in BAKA_TYPE))) return false;
  if (sp.country && !(sp.country in BAKA_COUNTRY)) return false;
  return sp.type === "manga" && !sp.character && !sp.source && !sp.chapters && !sp.chaptersMax;
}
