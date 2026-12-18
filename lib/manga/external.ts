// Manga, manhwa and novels that aren't on AniList, read straight from a source. Such a title is
// known by a key naming its source and the source's own id ("bd-PDmw1n8E", "md-<uuid>",
// "at-CMmV", novels "an-CMmV", MangaPill "mp-723", MangaKatana "mk-24409", MangaBuddy UK
// "mu-solo-leveling", WeebCentral "wc-01J76XYCPSY3C4BNPBRY8JMCBE"); it has its own page at /manga/<key> and is saved in the library
// under that key (see MediaId). Titles a source links to AniList go to their AniList page
// instead. Server only.

import * as atsumaru from "./atsumaru";
import { browseBaka, catalogInfo, getBaka, searchBaka, type BakaFilter, type BakaTitle, type KnownIds, type Site } from "./catalogs";
import * as asura from "./asura";
import * as lncrawl from "./lncrawl";
import { bakaRating, coverWorks } from "./covers";
import * as mangabuddy from "./mangabuddy";
import * as mangabuddy1 from "./mangabuddy1";
import * as mangadex from "./mangadex";
import * as mangafire from "./mangafire";
import * as mangakatana from "./mangakatana";
import * as mangapill from "./mangapill";
import * as weebcentral from "./weebcentral";
import type { Chapter } from "./mangadex";
import type { SourceChapters } from "./sources";
import { norm } from "./text";
import { withTimeout } from "../timeout";

const KEY = /^(bd|md|at|an|mp|mk|mu|wc|mf|mb|ln)-([A-Za-z0-9_-]{1,400})$/;

export function isExternalKey(key: string): boolean {
  return KEY.test(key);
}

export type ExternalManga = {
  key: string;
  title: string;
  altNames: string[];
  cover: string | null;
  description: string | null;
  genres: string[];
  status: string | null;
  year: number | null;
  /** "MANGA", "MANHWA", "MANHUA" or "NOVEL" (shown as the type). */
  format: string;
  /** "KR" / "CN" for manhwa / manhua, so saved entries get the same labels as AniList ones. */
  countryOfOrigin: string | null;
  /** Where it comes from, e.g. "MangaBuddy". */
  sourceName: string;
  /** Set when the source (or MangaBaka) links the title to AniList: its page is there instead. */
  anilistId: number | null;
  authors: string[];
  /** The title on MangaUpdates, MangaBaka, MangaDex…, for the link icons. */
  links: Site[];
};

/** A search result: enough for a card. */
export type ExternalHit = Pick<ExternalManga, "key" | "title" | "cover" | "format" | "year" | "sourceName"> & {
  /** 0–100, when a database (MangaBaka) rates it. */
  score?: number | null;
};

// MangaBuddy's covers want its Referer, like its pages.
const bdCover = (u?: string | null) => (u && mangabuddy.isCoverUrl(u) ? `/api/manga/image?u=${encodeURIComponent(u)}` : null);

const formatOf = (type: string | null | undefined, lang?: string | null) => {
  const t = `${type ?? ""} ${lang ?? ""}`.toLowerCase();
  if (/novel/.test(t)) return { format: "NOVEL", countryOfOrigin: null };
  if (/manwha|manhwa|\bko\b/.test(t)) return { format: "MANHWA", countryOfOrigin: "KR" };
  if (/manhua|\bzh/.test(t)) return { format: "MANHUA", countryOfOrigin: "CN" };
  return { format: "MANGA", countryOfOrigin: "JP" };
};
const names = (l: ({ name?: string } | string)[] | null | undefined) =>
  (l ?? []).map((g) => (typeof g === "string" ? g : (g.name ?? ""))).filter(Boolean);
const yearOf = (v: string | number | null | undefined) => {
  const y = typeof v === "number" && v > 3000 ? new Date(v).getFullYear() : Number(String(v ?? "").slice(0, 4));
  return y > 1900 ? y : null;
};
const STATUS: Record<string, string> = {
  ongoing: "RELEASING",
  publishing: "RELEASING",
  completed: "FINISHED",
  finished: "FINISHED",
  hiatus: "HIATUS",
  "on hiatus": "HIATUS",
  cancelled: "CANCELLED",
  dropped: "CANCELLED",
  discontinued: "CANCELLED",
};
const status = (s: string | null | undefined) => (s ? (STATUS[s.toLowerCase()] ?? s.toUpperCase()) : null);

type Base = Omit<ExternalManga, "authors" | "links"> & { adult: boolean; ids: KnownIds };

/** What the source itself says about a title, with the database ids it knows. */
async function fromSource(key: string, prefix: string, id: string): Promise<Base | null> {
  if (prefix === "ln") {
    const t = await lncrawl.getTitle(key);
    if (!t?.title) return null;
    return {
      key,
      title: t.title,
      altNames: [],
      cover: t.cover,
      description: t.synopsis,
      genres: t.tags.slice(0, 8),
      status: null,
      year: null,
      format: "NOVEL",
      countryOfOrigin: null,
      sourceName: t.source,
      anilistId: null,
      adult: false,
      ids: {},
    };
  }
  if (prefix === "bd") {
    const t = await mangabuddy.getTitle(id);
    if (!t) return null;
    const genres = names(t.genres);
    const tracker = (slug: string, re: RegExp) => t.trackers?.find((x) => x.slug === slug)?.url?.match(re)?.[1] ?? null;
    return {
      key,
      title: t.name,
      altNames: names(t.alt_names),
      cover: bdCover(t.cover),
      description: t.summary ?? null,
      genres,
      status: status(t.status),
      year: yearOf(t.release_date),
      ...formatOf(genres.find((g) => /manhwa|manhua/i.test(g))),
      sourceName: "MangaBuddy",
      anilistId: mangabuddy.anilistIdOf(t),
      adult: !!t.is_adult,
      ids: {
        mangabaka: tracker("mangabaka", /mangabaka\.org\/(\d+)/),
        mangaupdates: tracker("mangaupdates", /series\/([a-z0-9]+)/i),
        mangadex: tracker("mangadex", /title\/([0-9a-f-]{36})/i),
        mal: tracker("mal", /manga\/(\d+)/),
      },
    };
  }
  if (prefix === "md") {
    const t = await mangadex.getTitle(id);
    if (!t) return null;
    return {
      key,
      title: t.title,
      altNames: t.altTitles,
      cover: t.cover,
      description: t.description,
      genres: t.tags.slice(0, 8),
      status: status(t.status),
      year: t.year,
      ...formatOf(null, t.originalLanguage),
      sourceName: "MangaDex",
      anilistId: t.anilistId,
      adult: false,
      ids: { mangadex: t.id, mangaupdates: t.mangaUpdatesId, mal: t.malId },
    };
  }
  if (prefix === "mb") {
    const t = await getBaka(id);
    if (!t) return null;
    return {
      key,
      title: t.title,
      altNames: t.names.filter((n) => n !== t.title).slice(0, 8),
      cover: t.cover,
      description: t.description,
      genres: t.genres.slice(0, 10),
      status: t.status,
      year: t.year,
      ...formatOf(t.type),
      sourceName: "MangaBaka",
      anilistId: t.anilistId,
      adult: false,
      ids: { mangabaka: t.id, mangaupdates: t.mangaupdates, mangadex: t.mangadex, mal: t.mal },
    };
  }
  if (prefix === "mf") {
    const t = await mangafire.getTitle(id);
    if (!t) return null;
    return {
      key,
      title: t.title,
      altNames: t.altNames,
      cover: t.cover,
      description: t.description,
      genres: t.genres,
      status: status(t.status),
      year: t.year,
      ...formatOf(t.type),
      sourceName: "MangaFire",
      anilistId: t.anilistId,
      adult: t.adult,
      ids: { mangaupdates: t.mangaupdates, mangadex: t.mangadex, mangabaka: t.mangabaka, mal: t.malId },
    };
  }
  if (prefix === "mp" || prefix === "mk" || prefix === "mu" || prefix === "wc") return fromScraped(key, prefix, id);
  // Atsumaru: comics ("at") and novels ("an") share one catalogue.
  const t = await atsumaru.getTitle(id);
  if (!t || (t.medium === "Novel") !== (prefix === "an")) return null;
  return {
    key,
    title: t.englishTitle || t.title,
    altNames: [t.title, ...(t.otherNames ?? [])].filter((n) => n !== (t.englishTitle || t.title)),
    cover: await atsumaru.posterUrl(t),
    description: t.synopsis ?? null,
    genres: [...names(t.genres), ...names(t.tags)].slice(0, 8),
    status: status(t.status),
    year: t.releaseYear ?? t.year ?? yearOf(t.released),
    ...formatOf(prefix === "an" ? "novel" : t.type),
    sourceName: "Atsumaru",
    anilistId: Number(t.anilistId) || null,
    adult: !!t.isAdult,
    ids: { mangabaka: t.mangaBakaId ?? null, mangaupdates: t.mangaUpdatesId ?? null, mal: t.malId ?? null },
  };
}

/** MangaPill, MangaKatana, MangaBuddy UK and WeebCentral: what their title pages say (no database ids). */
async function fromScraped(key: string, prefix: "mp" | "mk" | "mu" | "wc", id: string): Promise<Base | null> {
  const base = { key, anilistId: null, adult: false, ids: {} as KnownIds };
  if (prefix === "wc") {
    const t = await weebcentral.getTitle(id);
    if (!t) return null;
    return {
      ...base,
      title: t.title,
      altNames: t.altNames,
      cover: t.cover,
      description: t.description,
      genres: t.genres,
      status: status(t.status),
      year: t.year,
      ...formatOf(t.type),
      sourceName: "WeebCentral",
    };
  }
  if (prefix === "mp") {
    const t = await mangapill.getTitle(id);
    if (!t) return null;
    return {
      ...base,
      title: t.title,
      altNames: t.altNames,
      cover: t.cover,
      description: t.description,
      genres: t.genres,
      status: status(t.status),
      year: t.year,
      ...formatOf(t.type),
      sourceName: "MangaPill",
    };
  }
  if (prefix === "mk") {
    const t = await mangakatana.getTitle(id);
    if (!t) return null;
    return {
      ...base,
      title: t.title,
      altNames: t.altNames,
      cover: t.cover,
      description: t.description,
      genres: t.genres,
      status: status(t.status),
      year: null,
      ...formatOf(t.genres.find((g) => /manhwa|manhua/i.test(g))),
      sourceName: "MangaKatana",
    };
  }
  const t = await mangabuddy1.getTitle(id);
  if (!t) return null;
  return {
    ...base,
    title: t.title,
    altNames: [],
    cover: t.cover,
    description: t.description,
    genres: [],
    status: status(t.status),
    year: null,
    ...formatOf(t.kind),
    sourceName: "MangaBuddy UK",
  };
}

/**
 * A title's details by key, or null if the source doesn't have it. The description, genres and
 * links come from MangaBaka / MangaUpdates when they know the title (the source's own otherwise).
 */
export async function getExternal(key: string): Promise<ExternalManga | null> {
  const m = key.match(KEY);
  if (!m) return null;
  const base = await fromSource(key, m[1], m[2]);
  if (!base) return null;
  const { adult, ids, ...src } = base;
  // By its main title only: alternative names often include a related series' (see catalogInfo).
  // The extra details are a bonus: if MangaBaka / MangaUpdates are slow, the source's own page shows.
  const [info, coverOk] = await Promise.all([
    withTimeout(catalogInfo([src.title], ids), 3500, "manga catalog").catch(() => null),
    coverWorks(src.cover),
  ]);
  const anilistId = src.anilistId ?? info?.anilistId ?? null;
  return {
    ...src,
    anilistId,
    // The source's own cover when it loads, else MangaBaka's / MangaUpdates'.
    cover: (coverOk ? src.cover : null) ?? info?.cover ?? src.cover ?? null,
    description: info?.description || src.description,
    genres: info?.genres.length ? info.genres : src.genres,
    status: src.status ?? info?.status ?? null,
    year: src.year ?? info?.year ?? null,
    authors: info?.authors ?? [],
    links: info?.links ?? [],
  };
}

/** A title's chapters, as the chapter list and reader expect them (one source). */
export async function getExternalChapters(key: string): Promise<SourceChapters> {
  const m = key.match(KEY);
  if (!m) return {};
  const [, prefix, id] = m;
  // A MangaBaka title has no chapters of its own: every provider is asked for it by name.
  if (prefix === "mb") return providerChapters(id);
  const own = await ownChapters(key, prefix, id);
  if (prefix === "mf") return own;
  // MangaFire is only ever a chapter source here: its title is matched by exact name, and it adds
  // nothing when it can't be reached (see mangafire.ts).
  const base = await fromSource(key, prefix, id).catch(() => null);
  if (!base) return own;
  const fire = await withTimeout(
    mangafire.getChapters({ english: base.title, romaji: base.altNames[0] ?? null, native: null, userPreferred: base.title }),
    6000,
    "mangafire chapters",
  ).catch(() => [] as Chapter[]);
  return fire.length ? { ...own, mangafire: fire } : own;
}

/**
 * Chapters of a MangaBaka title from every provider, each found by exact title (the same way an
 * AniList manga's are), so any manga MangaBaka lists reads wherever a provider carries it.
 */
async function providerChapters(bakaId: string): Promise<SourceChapters> {
  const t = await getBaka(bakaId);
  if (!t) return {};
  const english = t.title;
  const others = t.names.filter((n) => n !== english);
  const native = others.find((n) => /[぀-ヿ㐀-鿿가-힯]/.test(n)) ?? null;
  const title = { english, romaji: others.find((n) => n !== native) ?? null, native, userPreferred: english };
  const wait = <T,>(p: Promise<T[]>) => withTimeout(p, 8000, "provider").catch(() => [] as T[]);
  const [dex, asuraL, katana, pill, buddy, buddy1, weeb, fire, atsu] = await Promise.all([
    t.mangadex ? wait(mangadex.getChapters(t.mangadex)) : [],
    wait(asura.getChapters(title)),
    wait(mangakatana.getChapters(title)),
    wait(mangapill.getChapters(title)),
    wait(mangabuddy.getChapters(title)),
    wait(mangabuddy1.getChapters(title)),
    wait(weebcentral.getChapters(title)),
    wait(mangafire.getChapters(title)),
    wait(atsumaru.getChapters(title, t.year)),
  ]);
  const all: SourceChapters = { mangadex: dex, asura: asuraL, mangakatana: katana, mangapill: pill, mangabuddy: buddy, mangabuddy1: buddy1, weebcentral: weeb, mangafire: fire, atsumaru: atsu };
  return Object.fromEntries(Object.entries(all).filter(([, list]) => list.length)) as SourceChapters;
}

/** The chapters of the title's own source. */
async function ownChapters(key: string, prefix: string, id: string): Promise<SourceChapters> {
  let list: Chapter[] = [];
  if (prefix === "ln") {
    list = await lncrawl.chapterList(key);
    return list.length ? { lncrawl: list } : {};
  }
  if (prefix === "bd") {
    const t = await mangabuddy.getTitle(id);
    list = t ? await mangabuddy.titleChapters(t.id, t.cv) : [];
    return list.length ? { mangabuddy: list } : {};
  }
  if (prefix === "md") {
    list = await mangadex.getChapters(id);
    return list.length ? { mangadex: list } : {};
  }
  if (prefix === "mp") {
    list = await mangapill.titleChapters(id);
    return list.length ? { mangapill: list } : {};
  }
  if (prefix === "mk") {
    list = await mangakatana.titleChapters(id);
    return list.length ? { mangakatana: list } : {};
  }
  if (prefix === "mu") {
    list = await mangabuddy1.titleChapters(id);
    return list.length ? { mangabuddy1: list } : {};
  }
  if (prefix === "mf") {
    list = await mangafire.titleChapters(id);
    return list.length ? { mangafire: list } : {};
  }
  if (prefix === "wc") {
    list = await weebcentral.titleChapters(id);
    return list.length ? { weebcentral: list } : {};
  }
  list = await atsumaru.chapterList(id, prefix === "an" ? "an" : "at");
  return list.length ? { atsumaru: list } : {};
}

/**
 * Titles matching a search that aren't on AniList, from every source. `onAniList` is every name
 * of AniList's own results for the same search: a source title going by one of them is already
 * listed there. MangaBuddy and MangaDex also say outright when a title is on AniList.
 */
export async function searchExternal(q: string, novel: boolean, onAniList: Set<string>, adult = false, bakaTitles?: BakaTitle[]): Promise<ExternalHit[]> {
  const known = (n: (string | null | undefined)[]) => n.some((x) => x && onAniList.has(norm(x)));
  // A slow site (MangaKatana's search can take 10+ s) just adds nothing.
  const settle = <T,>(p: Promise<T[]>) => withTimeout(p, 8000, "search").catch(() => [] as T[]);
  const [bd, md, at, mp, mk, mu, wc, mf, mb, ln] = await Promise.all([
    novel ? [] : settle(mangabuddy.searchTitles(q)),
    novel ? [] : settle(mangadex.searchTitles(q)),
    settle(atsumaru.searchTitles(q)),
    novel ? [] : settle(mangapill.searchTitles(q)),
    novel ? [] : settle(mangakatana.searchTitles(q)),
    novel ? [] : settle(mangabuddy1.searchTitles(q)),
    novel ? [] : settle(weebcentral.searchTitles(q)),
    // MangaFire (a big library) turns this Worker away; the relay in anilist-proxy/ fetches it.
    novel ? [] : settle(mangafire.searchTitles(q)),
    // MangaBaka lists far more manga than any one site; its titles read from whichever providers carry them.
    bakaTitles ?? (novel ? [] : await withRatings(await settle(searchBaka(q, 20, adult)))),
    // Light novels from lightnovel-crawler's sources (only when the novels service is set up).
    novel && lncrawl.configured() ? withTimeout(lncrawl.searchTitles(q), 15_000, "novel search").catch(() => [] as lncrawl.Hit[]) : [],
  ]);

  const hits: ExternalHit[] = [];
  // Adult (18+) titles stay hidden, as AniList's are, unless this is an adult search: then they are all
  // that is listed (the sites that don't carry adult titles add nothing). MangaBuddy's and Atsumaru's searches don't
  // include their AniList links: look at the details of the ones left.
  const bdLeft = bd.filter((t) => !!t.is_adult === adult && !known([t.name, ...names(t.alt_names)])).slice(0, 8);
  const atLeft = at
    .filter((t) => (t.medium === "Novel") === novel && !!t.isAdult === adult && !known([t.title, t.englishTitle, ...(t.otherNames ?? [])]))
    .slice(0, 8);
  const [bdFull, atFull] = await Promise.all([
    Promise.all(bdLeft.map((t) => mangabuddy.getTitle(t.id).catch(() => null))),
    Promise.all(atLeft.map((t) => atsumaru.getTitle(t.id).catch(() => null))),
  ]);
  bdLeft.forEach((t, i) => {
    if (bdFull[i] && (mangabuddy.anilistIdOf(bdFull[i]!) || !!bdFull[i]!.is_adult !== adult)) return;
    const genres = names(t.genres);
    hits.push({ key: `bd-${t.id}`, title: t.name, cover: bdCover(t.cover), year: yearOf(t.release_date), sourceName: "MangaBuddy", format: formatOf(genres.find((g) => /manhwa|manhua/i.test(g))).format });
  });
  for (const t of adult ? [] : md) {
    if (t.anilistId || known([t.title, ...t.altTitles])) continue;
    hits.push({ key: `md-${t.id}`, title: t.title, cover: t.cover, year: t.year, sourceName: "MangaDex", format: formatOf(null, t.originalLanguage).format });
  }
  for (const [i, t] of atLeft.entries()) {
    if (atFull[i]?.anilistId || !!atFull[i]?.isAdult !== adult) continue;
    hits.push({
      key: `${novel ? "an" : "at"}-${t.id}`,
      title: t.englishTitle || t.title,
      cover: await atsumaru.posterUrl(t),
      year: t.releaseYear ?? t.year ?? null,
      sourceName: "Atsumaru",
      format: formatOf(novel ? "novel" : t.type).format,
    });
  }
  // The scraped sites don't say what's on AniList: anything going by one of AniList's names is.
  for (const t of adult ? [] : ln.slice(0, 12)) {
    if (!known([t.title])) hits.push({ key: t.key, title: t.title, cover: null, year: null, sourceName: t.source.replace(/^www\./, ""), format: "NOVEL" });
  }
  for (const t of adult ? [] : mp.slice(0, 8)) {
    if (!known([t.title])) hits.push({ key: `mp-${t.id}`, title: t.title, cover: t.cover, year: null, sourceName: "MangaPill", format: "MANGA" });
  }
  for (const t of adult ? [] : mk.slice(0, 8)) {
    if (!known([t.title])) hits.push({ key: `mk-${t.id}`, title: t.title, cover: t.cover, year: null, sourceName: "MangaKatana", format: "MANGA" });
  }
  // MangaBuddy UK doesn't mark its adult titles: a title the databases call safe is listed as normal; one
  // they call adult or don't know at all (its doujinshi) only in an adult search.
  const muLeft = mu.slice(0, 8).filter((t) => !known([t.title]));
  const muRating = await Promise.all(muLeft.map((t) => bakaRating(t.title)));
  muLeft.forEach((t, i) => {
    if ((muRating[i] !== "safe") !== adult) return;
    hits.push({ key: `mu-${t.slug}`, title: t.title, cover: t.image ?? null, year: null, sourceName: "MangaBuddy UK", format: formatOf(t.kind).format });
  });
  for (const t of adult ? [] : wc.slice(0, 8)) {
    if (!known([t.title])) hits.push({ key: `wc-${t.id}`, title: t.title, cover: t.cover, year: null, sourceName: "WeebCentral", format: "MANGA" });
  }
  for (const t of adult ? [] : mf.slice(0, 10)) {
    if (!known([t.title])) hits.push({ key: `mf-${t.id}`, title: t.title, cover: t.cover, year: t.year, sourceName: "MangaFire", format: formatOf(t.type).format });
  }
  // MangaBaka's entries last (a title a site already listed keeps that site's card). One AniList has
  // opens AniList's page; it is listed here only when AniList's own results didn't include it.
  for (const t of mb) {
    if (known(t.names)) continue;
    hits.push({ key: `mb-${t.id}`, title: t.title, cover: t.cover, year: t.year, sourceName: "MangaBaka", format: formatOf(t.type).format, score: t.score });
  }
  // Several sites return loosely related titles for any search ("The Balls of the Elves" for
  // "The Discarded Former Knight…"): keep the ones that carry most of the words asked for.
  const words = norm(q).split(" ").filter((w) => w.length > 1);
  const relevant = (title: string) => {
    if (words.length < 2) return true;
    const have = new Set(norm(title).split(" "));
    return words.filter((w) => have.has(w) || norm(title).includes(w)).length >= Math.ceil(words.length * 0.6);
  };
  // One card per title: the first source to list it.
  const seen = new Set<string>();
  return hits.filter((h) => {
    const k = norm(h.title);
    if (seen.has(k) || !relevant(h.title)) return false;
    seen.add(k);
    return true;
  });
}

/**
 * MangaBaka's search results rarely carry a rating, so titles without one get MangaDex's user rating (one
 * request for the whole page, matched through the MangaDex id MangaBaka lists for the title).
 */
async function withRatings(titles: BakaTitle[]): Promise<BakaTitle[]> {
  const need = titles.filter((t) => t.score === null && t.mangadex);
  if (!need.length) return titles;
  const ratings = await withTimeout(mangadex.getRatings(need.map((t) => t.mangadex!)), 5000, "mangadex ratings").catch(() => new Map<string, number>());
  return titles.map((t) => (t.score === null && t.mangadex && ratings.has(t.mangadex) ? { ...t, score: ratings.get(t.mangadex)! } : t));
}

/** The search page's filters, as far as MangaBaka can apply them. */
export type Browse = {
  q?: string; formats: string[]; status?: string; genres: string[]; tags?: string[]; country?: string; minScore?: number; maxScore?: number;
  yearFrom?: number; yearTo?: number; sort?: string; page: number; adult: boolean; novel: boolean;
};

export const BAKA_TYPE: Record<string, string> = { MANGA: "manga", MANHWA: "manhwa", MANHUA: "manhua", NOVEL: "novel" };
/** AniList's country filter as MangaBaka's type (the countries it has a type for). */
export const BAKA_COUNTRY: Record<string, string> = { JP: "manga", KR: "manhwa", CN: "manhua" };
const BAKA_STATUS: Record<string, string> = { RELEASING: "releasing", FINISHED: "completed", HIATUS: "hiatus", CANCELLED: "cancelled", NOT_YET_RELEASED: "upcoming" };
const BAKA_SORT: Record<string, string> = {
  POPULARITY_DESC: "popularity_desc",
  TRENDING_DESC: "trending_7d",
  SCORE_DESC: "score_desc",
  START_DATE_DESC: "published_start_date_desc",
  START_DATE: "published_start_date_asc",
  TITLE_ROMAJI: "name_asc",
  TITLE_ENGLISH: "name_asc",
  TITLE_ROMAJI_DESC: "name_desc",
  CHAPTERS_DESC: "chapters_desc",
};

/**
 * Manga and manhwa from outside AniList for a search page: MangaBaka browsed with the page's filters
 * (type, status, genre, sort, page), plus — for a name search on the first page — every site's own search.
 * Titles AniList already shows (by name; and, when filtering without a name, any it links) are left out.
 */
function bakaFilter(b: Browse): BakaFilter {
  return {
    types: b.formats.length ? b.formats.map((f) => BAKA_TYPE[f]).filter(Boolean) : b.country && BAKA_COUNTRY[b.country] ? [BAKA_COUNTRY[b.country]] : [],
    status: b.status ? BAKA_STATUS[b.status] : undefined,
    genres: b.genres.filter((g) => g !== "Adult").map((g) => g.toLowerCase().replace(/ /g, "_")),
    tags: b.tags,
    sort: b.sort ? BAKA_SORT[b.sort] : b.q ? undefined : "popularity_desc",
    page: b.page,
  };
}

/** How many titles MangaBaka has for this search (its real count; AniList's own stops counting at 5,000). */
export async function browseTotal(b: Browse): Promise<number> {
  const res = await withTimeout(browseBaka(b.q ?? "", b.adult, bakaFilter({ ...b, page: 1 })), 6000, "baka count").catch(() => null);
  return res?.total ?? 0;
}

export async function browseExternal(b: Browse, onAniList: Set<string>): Promise<{ hits: ExternalHit[]; hasNext: boolean }> {
  const baka = await withTimeout(browseBaka(b.q ?? "", b.adult, bakaFilter(b)), 8000, "baka browse").catch(() => ({ titles: [] as BakaTitle[], hasNext: false, total: 0 }));
  const rated = await withRatings(baka.titles);
  // MangaBaka applies type, status and genre itself; years and (to be sure) the type are checked here. A title
  // without a year or type it can name doesn't count as a match.
  const types = new Set(b.formats.length ? b.formats.map((f) => BAKA_TYPE[f]) : b.country && BAKA_COUNTRY[b.country] ? [BAKA_COUNTRY[b.country]] : []);
  // A score filter keeps only rated titles (MangaBaka's rating is 0–100, like AniList's).
  const titles = rated.filter(
    (t) =>
      (!b.yearFrom || (t.year ?? 0) >= b.yearFrom) &&
      (!b.yearTo || (t.year ?? 9999) <= b.yearTo) &&
      (!b.minScore || (t.score ?? 0) >= b.minScore) &&
      (!b.maxScore || (t.score !== null && t.score <= b.maxScore)) &&
      (!types.size || types.has((t.type ?? "").toLowerCase())),
  );
  // The sites' own searches know nothing of genre, status, year, type, tag or score: only a search by name alone asks them.
  const filtered = b.formats.length || b.genres.some((g) => g !== "Adult") || b.tags?.length || b.country || b.minScore || b.maxScore || b.status || b.yearFrom || b.yearTo;
  if (b.q && b.page === 1 && !filtered) return { hits: await searchExternal(b.q, b.novel, onAniList, b.adult, titles), hasNext: baka.hasNext };
  const hits: ExternalHit[] = [];
  for (const t of titles) {
    // Filtering without a name: anything MangaBaka links to AniList is on AniList's own pages.
    if (t.anilistId || t.names.some((n) => onAniList.has(norm(n)))) continue;
    hits.push({ key: `mb-${t.id}`, title: t.title, cover: t.cover, year: t.year, sourceName: "MangaBaka", format: formatOf(t.type).format, score: t.score });
  }
  return { hits, hasNext: baka.hasNext };
}
