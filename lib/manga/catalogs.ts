// Manga databases besides AniList: MangaBaka (https://mangabaka.org, which also knows each
// title's AniList, MangaUpdates, Kitsu… ids), MangaUpdates (https://mangaupdates.com) and
// MangaDex. Used for titles that aren't on AniList (their details) and for the link icons on
// every manga page. Server only.

import { cached } from "../cache";
import { crudeTag, oneHarem } from "../search-genres";
import { englishName, norm } from "./text";

const HEADERS = { "User-Agent": "Mayoi/1.0 (+https://mayoi.co)", Accept: "application/json" };

async function json<T>(url: string, init: RequestInit = {}): Promise<T | null> {
  const res = await fetch(url, { ...init, headers: { ...HEADERS, ...init.headers }, next: { revalidate: 86400 }, signal: AbortSignal.timeout(10_000) }).catch(() => null);
  return res?.ok ? ((await res.json().catch(() => null)) as T | null) : null;
}

type Baka = {
  id: number;
  title?: string | null;
  native_title?: string | null;
  romanized_title?: string | null;
  titles?: { title?: string; language?: string; traits?: string[]; is_primary?: boolean }[] | null;
  content_rating?: string | null;
  state?: string | null;
  merged_with?: number | null;
  original_language?: string | null;
  /** MangaBaka's rating, 0–100. */
  rating?: number | null;
  description?: string | null;
  cover?: { x350?: { x1?: string } | null; raw?: { url?: string } | null } | null;
  genres?: string[] | null;
  tags?: string[] | null;
  tags_v2?: { name: string; is_genre?: boolean; is_spoiler?: boolean; weight?: string | null; content_rating?: string | null }[] | null;
  year?: number | null;
  status?: string | null;
  type?: string | null;
  authors?: string[] | null;
  source?: Record<string, { id?: string | number | null } | null> | null;
};

/** Every name of a title, the English ones before those in other languages. */
const bakaNames = (b: Baka) => {
  const english = (b.titles ?? []).filter((t) => t.language === "en");
  return [b.title, b.native_title, b.romanized_title, ...[...english, ...(b.titles ?? [])].map((t) => t.title)].filter((t): t is string => !!t);
};

/** One MangaBaka title, or null when there is no such one. Throws when it is too busy to answer (see bakaSearch): opening a title asks for it several times. */
async function bakaById(id: number | string): Promise<Baka | null> {
  if (!/^\d{1,9}$/.test(String(id))) return null;
  return cached<Baka | null>(`manga:baka:id:${id}`, { fresh: 86400, keep: 7 * 86400, persist: (b) => JSON.stringify(b).length < 60_000 }, async () => {
    const res = await fetch(`https://api.mangabaka.org/v1/series/${id}`, { headers: HEADERS, signal: AbortSignal.timeout(10_000) });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`MangaBaka answered ${res.status}`);
    return ((await res.json()) as { data?: Baka }).data ?? null;
  });
}

/** A MangaBaka title as a search result or a title page needs it. */
export type BakaTitle = {
  id: number;
  /** The English title when there is one, else the main (romanized) one. */
  title: string;
  /** Every name it goes by. */
  names: string[];
  cover: string | null;
  description: string | null;
  genres: string[];
  type: string | null;
  year: number | null;
  status: string | null;
  authors: string[];
  anilistId: number | null;
  mangaupdates: string | null;
  mangadex: string | null;
  mal: string | null;
  /** MangaBaka's rating, 0–100, or null when it has none. */
  score: number | null;
};

function toBakaTitle(b: Baka): BakaTitle {
  const id = (k: string) => {
    const v = b.source?.[k]?.id;
    return v ? String(v) : null;
  };
  return {
    id: b.id,
    title: englishName(b.titles, b.title) || b.title || b.romanized_title || b.native_title || String(b.id),
    names: [...new Set(bakaNames(b))],
    cover: b.cover?.x350?.x1 ?? b.cover?.raw?.url ?? null,
    description: b.description ?? null,
    genres: (b.genres ?? []).map(genre),
    type: b.type ?? null,
    year: b.year ?? null,
    status: b.status ? (STATUS[b.status] ?? b.status.toUpperCase()) : null,
    authors: b.authors ?? [],
    anilistId: Number(b.source?.anilist?.id) || null,
    mangaupdates: id("manga_updates"),
    mangadex: id("mangadex"),
    mal: id("my_anime_list"),
    score: typeof b.rating === "number" && b.rating > 0 ? b.rating : null,
  };
}

const SAFE_RATINGS = new Set(["safe", "suggestive"]);
const ADULT_RATINGS = new Set(["erotica", "pornographic"]);

type BakaPage = { titles: BakaTitle[]; hasNext: boolean; total: number };

/**
 * One MangaBaka search, minus merged duplicates. Adult (erotica / pornographic) titles only when `adult`, and then only
 * those. It answers an address about ten times in ten seconds, so answers are kept (in memory) and nothing is asked
 * twice at once. Throws when it doesn't answer: that isn't "nothing found".
 */
function bakaSearch(qs: string, adult: boolean, tagsNot: string[] = []): Promise<BakaPage> {
  return cached(`manga:baka:${adult}:${tagsNot}:${qs}`, { fresh: 86400, keep: 7 * 86400, persist: false }, async () => {
    const res = await json<{ data?: Baka[]; pagination?: { next?: string | null; count?: number } }>(`https://api.mangabaka.org/v1/series/search?${qs}`);
    if (!res) throw new Error("MangaBaka didn't answer");
    const ok = adult ? ADULT_RATINGS : SAFE_RATINGS;
    // It leaves tags out by number only, so those titles are dropped here.
    const unwanted = (b: Baka) => tagsNot.some((t) => b.tags?.includes(t));
    return {
      titles: (res.data ?? []).filter((b) => !unwanted(b) && !b.merged_with && (b.state ?? "active") === "active" && ok.has(b.content_rating ?? "safe")).map(toBakaTitle),
      hasNext: !!res.pagination?.next,
      total: res.pagination?.count ?? 0,
    };
  });
}

/** MangaBaka's search by name: every manga it knows (hundreds of thousands). */
export const searchBaka = async (q: string, limit = 20, adult = false): Promise<BakaTitle[]> => (await bakaSearch(`q=${encodeURIComponent(q)}&limit=${limit}`, adult)).titles;

/** Filters MangaBaka's search understands (the site's own filters are mapped to these in external.ts). */
export type BakaFilter = { types?: string[]; status?: string; genres?: string[]; tags?: string[]; genresNot?: string[]; tagsNot?: string[]; sort?: string; page?: number };

/**
 * MangaBaka's search with filters, as one page: with no name it simply browses its catalogue by those
 * filters (type, status, genre, sort). Adult (erotica / pornographic) titles only when `adult`.
 */
export async function browseBaka(q: string, adult: boolean, f: BakaFilter = {}): Promise<BakaPage> {
  const qs = new URLSearchParams({ limit: "24", page: String(f.page ?? 1) });
  if (q) qs.set("q", q);
  for (const t of f.types ?? []) qs.append("type", t);
  if (f.status) qs.set("status", f.status);
  for (const g of f.genres ?? []) qs.append("genre", g);
  for (const t of f.tags ?? []) qs.append("tag", t);
  for (const g of f.genresNot ?? []) qs.append("genre_not", g);
  if (f.sort) qs.set("sort_by", f.sort);
  for (const r of adult ? ["erotica", "pornographic"] : ["safe", "suggestive"]) qs.append("content_rating", r);
  return bakaSearch(String(qs), adult, f.tagsNot);
}

/** One MangaBaka title by id, or null (adult ones too: they stay hidden). */
export async function getBaka(id: number | string): Promise<BakaTitle | null> {
  const b = await bakaById(id);
  // Adult ones open too (they're only listed by an adult search); nothing else links to them.
  return b ? toBakaTitle(b) : null;
}

/** The MangaBaka entry for a title: the one with this AniList id, else one going by one of these names. */
async function bakaFind(names: string[], anilistId?: number | null): Promise<Baka | null> {
  const wanted = new Set(names.map(norm));
  for (const q of names.slice(0, 2)) {
    const res = await json<{ data?: Baka[] }>(`https://api.mangabaka.org/v1/series/search?q=${encodeURIComponent(q)}&limit=10`);
    const hits = res?.data ?? [];
    const hit = anilistId
      ? hits.find((b) => Number(b.source?.anilist?.id) === anilistId)
      : hits.find((b) => bakaNames(b).some((n) => wanted.has(norm(n))));
    if (hit) return hit;
  }
  return null;
}

/** MangaBaka's English title for an AniList manga that has none of its own (null if it has no English one). */
export async function englishTitle(names: string[], anilistId: number): Promise<string | null> {
  const b = await bakaFind(names, anilistId).catch(() => null);
  return englishName(b?.titles, b?.title);
}

type MangaUpdates = {
  description?: string | null;
  image?: { url?: { original?: string } } | null;
  genres?: { genre?: string }[] | null;
  year?: string | null;
  type?: string | null;
};

/** MangaUpdates ids in URLs are base 36 ("sck9kao"); its API wants the number. */
async function mangaUpdatesById(slug: string): Promise<MangaUpdates | null> {
  if (!/^[a-z0-9]{1,12}$/i.test(slug)) return null;
  return json<MangaUpdates>(`https://api.mangaupdates.com/v1/series/${parseInt(slug, 36)}`);
}

export type Site = { name: string; domain: string; href: string };

/** What the databases add to a title: details for one that isn't on AniList, and links. */
export type CatalogInfo = {
  description: string | null;
  cover: string | null;
  genres: string[];
  tags: string[];
  year: number | null;
  status: string | null;
  type: string | null;
  authors: string[];
  /**
   * The title's AniList page, when MangaBaka knows it and was reached through an id (a match by
   * name can be a related series: side stories often go by the main series' names too).
   */
  anilistId: number | null;
  links: Site[];
};

/** Ids a source already knows; whatever's missing is looked up on MangaBaka by name. */
export type KnownIds = { mangabaka?: number | string | null; mangaupdates?: string | null; mangadex?: string | null; mal?: number | string | null };

const STATUS: Record<string, string> = { releasing: "RELEASING", ongoing: "RELEASING", completed: "FINISHED", hiatus: "HIATUS", cancelled: "CANCELLED" };
// MangaBaka's genres are slugs ("slice_of_life").
const genre = (g: string) => g.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

const WEIGHTS = ["defining", "core", "recurrent", "incidental", "unweighted"];
/** A title's tags, the ones it is most about first. No spoilers, and nothing explicit. */
function bakaTags(b: Baka | null): string[] {
  const names = (b?.tags_v2 ?? [])
    .filter((t) => !t.is_genre && !t.is_spoiler && SAFE_RATINGS.has(t.content_rating ?? "safe") && !crudeTag(t.name))
    .sort((x, y) => WEIGHTS.indexOf(x.weight ?? "unweighted") - WEIGHTS.indexOf(y.weight ?? "unweighted"))
    .map((t) => oneHarem(t.name));
  return [...new Set(names)].slice(0, 40);
}

/**
 * Details and links from MangaBaka and MangaUpdates (MangaUpdates' description when MangaBaka
 * has none). `names`: the title's names, for finding it on MangaBaka when its id isn't known.
 */
export async function catalogInfo(names: string[], ids: KnownIds = {}, anilistId: number | null = null): Promise<CatalogInfo> {
  const baka = await (ids.mangabaka ? bakaById(ids.mangabaka) : bakaFind(names, anilistId)).catch(() => null);
  const muSlug = ids.mangaupdates ?? (baka?.source?.manga_updates?.id ? String(baka.source.manga_updates.id) : null);
  const mu = !baka?.description && muSlug ? await mangaUpdatesById(muSlug).catch(() => null) : null;
  const mal = ids.mal ?? baka?.source?.my_anime_list?.id ?? null;

  const links: (Site | null)[] = [
    mal ? { name: "MyAnimeList", domain: "myanimelist.net", href: `https://myanimelist.net/manga/${mal}` } : null,
    muSlug ? { name: "MangaUpdates", domain: "mangaupdates.com", href: `https://www.mangaupdates.com/series/${muSlug}` } : null,
    baka ? { name: "MangaBaka", domain: "mangabaka.org", href: `https://mangabaka.org/${baka.id}` } : null,
    ids.mangadex ? { name: "MangaDex", domain: "mangadex.org", href: `https://mangadex.org/title/${ids.mangadex}` } : null,
  ];
  return {
    description: baka?.description || mu?.description || null,
    cover: baka?.cover?.x350?.x1 ?? baka?.cover?.raw?.url ?? mu?.image?.url?.original ?? null,
    genres: baka?.genres?.length ? baka.genres.map(genre) : (mu?.genres ?? []).map((g) => g.genre ?? "").filter(Boolean),
    tags: bakaTags(baka),
    year: baka?.year ?? (Number(mu?.year) || null),
    status: baka?.status ? (STATUS[baka.status] ?? baka.status.toUpperCase()) : null,
    type: baka?.type ?? mu?.type ?? null,
    authors: baka?.authors ?? [],
    anilistId: ids.mangabaka ? Number(baka?.source?.anilist?.id) || null : null,
    links: links.filter((s): s is Site => !!s),
  };
}
