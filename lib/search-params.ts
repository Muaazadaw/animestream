// The search page's URL filters as AniList / external-source requests, shared by the page (first page)
// and /api/search/more (the pages that load as you scroll). Server only.

import { ADULT_GENRE, searchAnime, type SearchParams } from "./anilist";
import type { Browse } from "./manga/external";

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
    yearFrom: y.from,
    yearTo: y.to,
    sort: sp.sort,
    page,
    adult: isAdultSearch(sp),
    novel: csv(sp.formats).includes("NOVEL"),
  };
}

/**
 * Whether other sources' titles are mixed into this manga search. Filters MangaBaka can't apply (score,
 * tags, source, country, chapters) turn them off.
 */
export function externalEnabled(sp: Sp): boolean {
  return sp.type === "manga" && !sp.character && !sp.score && !sp.scoreMax && !sp.tags && !sp.source && !sp.country && !sp.chapters && !sp.chaptersMax;
}

const CAP = 5000; // AniList stops counting here

/**
 * How many titles AniList really has for a search. Its own total tops out at 5,000, so a bigger result is
 * counted by splitting the release years in halves until every slice is under the cap (undated titles are
 * missed, hence `approx`). `budget` limits the requests (AniList allows the site 30 a minute, shared with every
 * search); a slice that can't be counted adds 0.
 */
export async function countAniList(p: SearchParams, budget = 6): Promise<{ n: number; approx: boolean }> {
  let left = budget;
  let approx = false;
  const slice = async (lo: number, hi: number): Promise<number> => {
    if (left-- <= 0) return (approx = true), 0;
    const t = (await searchAnime({ ...p, yearFrom: lo, yearTo: hi, page: 1 })).pageInfo.total ?? 0;
    if (t < CAP || lo >= hi) return t;
    const mid = Math.floor((lo + hi) / 2);
    return (await Promise.all([slice(lo, mid), slice(mid + 1, hi)])).reduce((a, b) => a + b, 0);
  };
  const first = (await searchAnime({ ...p, page: 1 })).pageInfo.total ?? 0;
  if (first < CAP) return { n: first, approx: false };
  const n = await slice(p.yearFrom ?? 1900, p.yearTo ?? new Date().getFullYear() + 2);
  // Slices past the budget count 0, but the whole is at least the cap.
  return { n: Math.max(n, CAP), approx: true };
}
