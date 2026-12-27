// How a search's format pick becomes AniList queries, and how their answers become one page of results.
// Pure, so tests/ can run it.

import type { MediaCard, SearchParams } from "./anilist";

/**
 * Korean and Chinese comics as search "formats". AniList files them as MANGA and tells them
 * apart by country of origin, so these become MANGA from those countries.
 */
export const COMIC_FORMATS = ["MANHWA", "MANHUA"];
const COMIC_COUNTRIES: Record<string, string[]> = { MANHWA: ["KR"], MANHUA: ["CN", "TW"] };
const COMIC_COUNTRY_LIST = Object.values(COMIC_COUNTRIES).flat();

/** One AniList query of a search: formats and the countries they may come from. */
type Branch = { formats?: string[]; countryIn?: string[]; countryNotIn?: string[] };

/**
 * The queries a format pick needs, ORed together. "Manga" is MANGA from anywhere but Korea, China
 * and Taiwan; "Manhwa" MANGA from Korea; "Manhua" MANGA from China or Taiwan; other formats come
 * from any country. A picked country is ANDed with each. No branches: nothing can match (Manhwa
 * from Japan, say).
 */
export function formatBranches(formats: string[] = [], country?: string): Branch[] {
  const comics = formats.filter((f) => f === "MANGA" || f in COMIC_COUNTRIES);
  const rest = formats.filter((f) => !comics.includes(f));
  if (!comics.length) return [{ formats: rest.length ? rest : undefined, countryIn: country ? [country] : undefined }];
  const picked = comics.flatMap((f) => COMIC_COUNTRIES[f] ?? []);
  const plain = comics.includes("MANGA");
  if (country) {
    const comicOk = COMIC_COUNTRY_LIST.includes(country) ? picked.includes(country) : plain;
    const f = [...(comicOk ? ["MANGA"] : []), ...rest];
    return f.length ? [{ formats: f, countryIn: [country] }] : [];
  }
  const left = COMIC_COUNTRY_LIST.filter((c) => !picked.includes(c));
  // Manga, Manhwa and Manhua all ticked: every comic, no country needed.
  if (plain && !left.length) return [{ formats: ["MANGA", ...rest] }];
  const comic: Branch = plain ? { formats: ["MANGA"], countryNotIn: left } : { formats: ["MANGA"], countryIn: picked };
  return rest.length ? [comic, { formats: rest }] : [comic];
}

type Ranked = MediaCard & {
  startDate?: { year: number | null; month: number | null; day: number | null };
  popularity?: number | null;
  trending?: number | null;
  favourites?: number | null;
};
/** searchAnimeRequest's answer: one Page per branch. */
export type SearchAnswer = Record<string, { pageInfo: { hasNextPage: boolean; total?: number }; media: Ranked[] }>;
export type SearchPage = { pageInfo: { hasNextPage: boolean; total: number }; media: MediaCard[] };

const dateOf = (m: Ranked) => {
  const d = m.startDate;
  return d?.year ? d.year * 10000 + (d.month ?? 12) * 100 + (d.day ?? 31) : Infinity;
};
/** How the branches' results are merged for each sort (smaller first; undated titles last either way). */
const SORT_VALUE: Record<string, (m: Ranked) => number> = {
  POPULARITY_DESC: (m) => -(m.popularity ?? 0),
  TRENDING_DESC: (m) => -(m.trending ?? 0),
  SCORE_DESC: (m) => -(m.averageScore ?? 0),
  FAVOURITES_DESC: (m) => -(m.favourites ?? 0),
  START_DATE_DESC: (m) => (dateOf(m) === Infinity ? Infinity : -dateOf(m)),
  START_DATE: dateOf,
};

/**
 * One page of a search from the answer to searchAnimeRequest's query: the branches' results merged
 * in the sort's order (no answer: the empty page).
 * shortcut: page n of a search with several branches merges page n of each, so the order is exact within a page but only
 * close across pages; upgrade to per-branch cursors if that shows.
 */
export function searchResult(data: SearchAnswer | null, p: Pick<SearchParams, "search" | "sort">): SearchPage {
  const parts = Object.values(data ?? {});
  const all: Ranked[] = parts.flatMap((b) => b.media);
  // Two genre questions can both bring the same title.
  const media = [...new Map(all.map((m) => [m.id, m])).values()];
  const sort = p.sort || (p.search ? "" : "POPULARITY_DESC");
  if (parts.length > 1 && sort === "TITLE_ROMAJI") media.sort((a, b) => (a.title.romaji ?? "").localeCompare(b.title.romaji ?? ""));
  else if (parts.length > 1 && SORT_VALUE[sort]) media.sort((a, b) => SORT_VALUE[sort](a) - SORT_VALUE[sort](b));
  return {
    // AniList answers 5,000 on page 1 whenever it hasn't counted (a filtered list of 39 said 5,000), so that value means "unknown".
    // Branches that share titles can't be added up either.
    pageInfo: { hasNextPage: parts.some((b) => b.pageInfo.hasNextPage), total: media.length < all.length || parts.some((b) => (b.pageInfo.total ?? 0) >= 5000) ? 0 : parts.reduce((n, b) => n + (b.pageInfo.total ?? 0), 0) },
    media: searchOrder(media, p),
  };
}

/**
 * A text search with no sort picked: AniList chooses the matches, listed in the order they
 * came out, so a franchise reads Season 1, 2, 3… with its specials and movies in between.
 */
export function searchOrder<T extends Ranked>(media: T[], p: Pick<SearchParams, "search" | "sort">): T[] {
  if (!p.search || p.sort) return media;
  return [...media].sort((a, b) => dateOf(a) - dateOf(b));
}
