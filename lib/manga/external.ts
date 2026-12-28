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
import type { MangaSourceId, SourceChapters } from "./sources";
import { matchesSearch, nameKey, norm, pickByName } from "./text";
import type { MediaTitle, QuickHit } from "../anilist";
import type { MediaId } from "../state";
import { ADULT_GENRE, bakaTerms } from "../search-genres";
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
  tags: string[];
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
  /** Its AniList id, when it has one after all: the card opens that page. */
  anilistId?: number | null;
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

type Base = Omit<ExternalManga, "authors" | "links" | "tags"> & { adult: boolean; ids: KnownIds };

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
    tags: info?.tags ?? [],
    status: src.status ?? info?.status ?? null,
    year: src.year ?? info?.year ?? null,
    authors: info?.authors ?? [],
    links: info?.links ?? [],
  };
}

/** A title's chapters, as the chapter list and reader expect them: its own source's, or every provider's (see namedChapters). */
export async function getExternalChapters(key: string): Promise<SourceChapters> {
  const m = key.match(KEY);
  if (!m) return {};
  const [, prefix, id] = m;
  // MangaBaka's and MangaBuddy's titles have no chapters of their own: every provider is asked for them by name.
  if (prefix === "mb") {
    const t = await getBaka(id);
    if (!t) return {};
    if (t.type === "novel") return novelChapters(key, askAs(t.title, t.names).title, t.year);
    return namedChapters(t.title, t.names, t.year, t);
  }
  if (prefix === "bd") {
    const t = await fromSource(key, prefix, id);
    return t ? namedChapters(t.title, t.altNames, t.year, t.ids) : {};
  }
  return ownChapters(key, prefix, id);
}

/** The sources that can be asked under a different one of a title's names. (Atsumaru tries them itself, and only when it has to: each question costs money.) */
export const NAME_SOURCES: Partial<Record<MangaSourceId, (title: MediaTitle) => Promise<Chapter[]>>> = {
  asura: asura.getChapters,
  mangakatana: mangakatana.getChapters,
  mangapill: mangapill.getChapters,
  mangabuddy1: mangabuddy1.getChapters,
  weebcentral: weebcentral.getChapters,
};

/**
 * Sites list a title under any of its names: the sources with no chapters, or far fewer than the best one, are asked
 * again under its other names (all at once, then the longest list wins). What they have is added to `found`.
 */
export async function askOtherNames(found: SourceChapters, others: string[], ask: (source: MangaSourceId, title: MediaTitle, i: number) => Promise<Chapter[] | null>): Promise<void> {
  const best = Math.max(0, ...Object.values(found).map((l) => l?.length ?? 0));
  const longest = await Promise.all(
    (Object.keys(NAME_SOURCES) as MangaSourceId[])
      .filter((source) => (found[source]?.length ?? 0) < Math.max(1, best * 0.6))
      .map(async (source) => {
        const tries = await Promise.all(others.map((name, i) => ask(source, { english: name, romaji: null, native: null, userPreferred: name }, i)));
        return [source, tries.reduce<Chapter[]>((m, l) => (l && l.length > m.length ? l : m), [])] as const;
      }),
  );
  // A handful of chapters under another name is another manga ("Romantic Egoist" for Ouran), not a short list of this one.
  const enough = 0.3 * (best || Math.max(0, ...longest.map(([, l]) => l.length)));
  for (const [source, list] of longest) if (list.length > (found[source]?.length ?? 0) && list.length >= enough) found[source] = list;
}

/** A title's names as the sources are asked for them: like an AniList title, plus up to three more in our letters. */
export function askAs(english: string, names: string[]): { title: MediaTitle; others: string[] } {
  const rest = names.filter((n) => norm(n) !== norm(english));
  const native = rest.find((n) => /[぀-ヿ㐀-鿿가-힯]/.test(n)) ?? null;
  const latin = rest.filter((n) => n.length >= 4 && /^[\p{Script=Latin}\P{L}]+$/u.test(n));
  return { title: { english, romaji: latin[0] ?? null, native, userPreferred: english }, others: latin.slice(1, 4) };
}

/** MangaDex's id for a title that isn't linked to it: a result going by one of its names. */
async function mangadexIdOf(names: string[], mangaupdates?: string | null): Promise<string | null> {
  const wanted = new Set(names.map(norm));
  for (const q of names) {
    const found = (await mangadex.searchTitles(q)).filter((t) => !t.anilistId && (!mangaupdates || !t.mangaUpdatesId || t.mangaUpdatesId === mangaupdates));
    const hit = pickByName(found, wanted, (t) => t.title, (t) => t.altTitles);
    if (hit) return hit.id;
  }
  return null;
}

/**
 * Chapters of a title from every provider, each found by exact title (the same way an AniList manga's
 * are), so any manga MangaBaka or MangaBuddy lists reads wherever a provider carries it.
 */
async function namedChapters(english: string, names: string[], year: number | null, ids: KnownIds): Promise<SourceChapters> {
  const { title, others } = askAs(english, names);
  const wait = (p: Promise<Chapter[]>, ms = 8000) => withTimeout(p, ms, "provider").catch(() => [] as Chapter[]);
  const latin = [english, title.romaji, ...others].filter((n): n is string => !!n);
  const lists = await Promise.all([
    wait((async () => {
      const id = ids.mangadex ?? (await mangadexIdOf(latin, ids.mangaupdates));
      return id ? mangadex.getChapters(id) : [];
    })()).then((l) => ["mangadex", l] as const),
    ...Object.entries(NAME_SOURCES).map(async ([source, ask]) => [source, await wait(ask(title))] as const),
    wait(atsumaru.getChapters(title, year)).then((l) => ["atsumaru", l] as const),
  ]);
  const found = Object.fromEntries(lists.filter(([, l]) => l.length)) as SourceChapters;
  if (others.length) await askOtherNames(found, others, (source, t) => wait(NAME_SOURCES[source]!(t), 4000));
  if (others.length && !Object.keys(found).length) {
    const list = await wait(atsumaru.getChapters(title, year, others));
    if (list.length) found.atsumaru = list;
  }
  return found;
}

/** A novel's text chapters. (The comic sites would answer with the comic made from it.) */
async function novelChapters(key: string, title: MediaTitle, year: number | null): Promise<SourceChapters> {
  const list = await atsumaru.getNovelChapters(title, year).catch(() => [] as Chapter[]);
  if (list.length) return { atsumaru: list };
  const ln = lncrawl.configured() ? await lncrawl.novelKey(key, title).catch(() => null) : null;
  return ln ? ownChapters(ln, "ln", "") : {};
}

/** The chapters of the title's own source. */
async function ownChapters(key: string, prefix: string, id: string): Promise<SourceChapters> {
  let list: Chapter[] = [];
  if (prefix === "ln") {
    list = await lncrawl.chapterList(key);
    return list.length ? { lncrawl: list } : {};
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
 * Titles matching a search that aren't on AniList, from every source. `onAniList` is every name (as a
 * `nameKey`) of AniList's own results for the same search: a source title going by one of them is already
 * listed there. MangaBuddy and MangaDex also say outright when a title is on AniList.
 */
export async function searchExternal(q: string, novel: boolean, onAniList: Set<string>, adult = false, bakaTitles?: BakaTitle[]): Promise<ExternalHit[]> {
  const known = (n: (string | null | undefined)[], isNovel = novel) => n.some((x) => x && onAniList.has(nameKey(x, isNovel)));
  // A slow site (MangaKatana's search can take 10+ s) just adds nothing.
  const settle = <T,>(p: Promise<T[]>, ms = 8000) => withTimeout(p, ms, "search").catch(() => [] as T[]);
  const [bd, md, at, mp, mk, mu, wc, mb, ln] = await Promise.all([
    novel ? [] : settle(mangabuddy.searchTitles(q)),
    novel ? [] : settle(mangadex.searchTitles(q)),
    settle(atsumaru.searchTitles(q)),
    novel ? [] : settle(mangapill.searchTitles(q)),
    novel ? [] : settle(mangakatana.searchTitles(q)),
    novel ? [] : settle(mangabuddy1.searchTitles(q)),
    novel ? [] : settle(weebcentral.searchTitles(q)),
    // MangaBaka lists far more manga than any one site; its titles read from whichever providers carry them.
    bakaTitles ?? (novel ? [] : await withRatings(await settle(searchBaka(q, 20, adult)))),
    // Light novels from lightnovel-crawler's sources (only when the novels service is set up).
    // It asks dozens of sites and can take 15 s; the search page waits 4.
    novel && lncrawl.configured() ? settle(lncrawl.searchTitles(q), 3000) : [],
  ]);

  // One card per title (the first source to list it), and only what was searched for.
  const hits: ExternalHit[] = [];
  const seen = new Set<string>();
  const add = (h: ExternalHit, others: string[] = [], asked: string[] = []) => {
    const isNovel = h.format === "NOVEL";
    if (seen.has(nameKey(h.title, isNovel)) || !matchesSearch(q, h.title, others)) return;
    for (const n of [h.title, ...asked]) seen.add(nameKey(n, isNovel));
    hits.push(h);
  };
  // MangaBaka's entries first: their pages ask every site for chapters under several names, so a site's own card under
  // one of those names is the same title again. One that is on AniList is listed here only when AniList's own results
  // didn't include it.
  for (const t of mb) {
    const { title, others } = askAs(t.title, t.names);
    if (!known(t.names, t.type === "novel")) add(bakaHit(t), t.names, [...(title.romaji ? [title.romaji] : []), ...others]);
  }
  // Adult (18+) titles stay hidden, as AniList's are, unless this is an adult search: then they are all
  // that is listed (the sites that don't carry adult titles add nothing). MangaBuddy's and Atsumaru's searches don't
  // include their AniList links: look at the details of the ones left (fewer of Atsumaru's: each costs money).
  const bdLeft = bd.filter((t) => !!t.is_adult === adult && !known([t.name, ...names(t.alt_names)]) && matchesSearch(q, t.name, names(t.alt_names))).slice(0, 8);
  const atLeft = at
    .filter((t) => (t.medium === "Novel") === novel && !!t.isAdult === adult && !known([t.title, t.englishTitle, ...(t.otherNames ?? [])]) && matchesSearch(q, t.englishTitle || t.title, [t.title, ...(t.otherNames ?? [])]))
    .slice(0, 4);
  const [bdFull, atFull] = await Promise.all([
    Promise.all(bdLeft.map((t) => mangabuddy.getTitle(t.id).catch(() => null))),
    Promise.all(atLeft.map((t) => atsumaru.getTitle(t.id).catch(() => null))),
  ]);
  bdLeft.forEach((t, i) => {
    if (bdFull[i] && (mangabuddy.anilistIdOf(bdFull[i]!) || !!bdFull[i]!.is_adult !== adult)) return;
    const genres = names(t.genres);
    add({ key: `bd-${t.id}`, title: t.name, cover: bdCover(t.cover), year: yearOf(t.release_date), sourceName: "MangaBuddy", format: formatOf(genres.find((g) => /manhwa|manhua/i.test(g))).format }, names(t.alt_names));
  });
  for (const t of adult ? [] : md) {
    if (t.anilistId || known([t.title, ...t.altTitles])) continue;
    add({ key: `md-${t.id}`, title: t.title, cover: t.cover, year: t.year, sourceName: "MangaDex", format: formatOf(null, t.originalLanguage).format }, t.altTitles);
  }
  for (const [i, t] of atLeft.entries()) {
    if (atFull[i]?.anilistId || !!atFull[i]?.isAdult !== adult) continue;
    add({
      key: `${novel ? "an" : "at"}-${t.id}`,
      title: t.englishTitle || t.title,
      cover: await atsumaru.posterUrl(t),
      year: t.releaseYear ?? t.year ?? null,
      sourceName: "Atsumaru",
      format: formatOf(novel ? "novel" : t.type).format,
    }, [t.title, ...(t.otherNames ?? [])]);
  }
  // The scraped sites don't say what's on AniList: anything going by one of AniList's names is.
  for (const t of adult ? [] : ln.slice(0, 12)) {
    if (!known([t.title])) add({ key: t.key, title: t.title, cover: null, year: null, sourceName: t.source.replace(/^www\./, ""), format: "NOVEL" });
  }
  for (const t of adult ? [] : mp.slice(0, 8)) {
    if (!known([t.title])) add({ key: `mp-${t.id}`, title: t.title, cover: t.cover, year: null, sourceName: "MangaPill", format: "MANGA" });
  }
  for (const t of adult ? [] : mk.slice(0, 8)) {
    if (!known([t.title])) add({ key: `mk-${t.id}`, title: t.title, cover: t.cover, year: null, sourceName: "MangaKatana", format: "MANGA" });
  }
  // MangaBuddy UK doesn't mark its adult titles: a title the databases call safe is listed as normal; one
  // they call adult or don't know at all (its doujinshi) only in an adult search.
  const muLeft = mu.slice(0, 8).filter((t) => !known([t.title]) && !seen.has(nameKey(t.title, false)) && matchesSearch(q, t.title));
  const muRating = await Promise.all(muLeft.map((t) => bakaRating(t.title)));
  muLeft.forEach((t, i) => {
    if ((muRating[i] !== "safe") !== adult) return;
    add({ key: `mu-${t.slug}`, title: t.title, cover: t.image ?? null, year: null, sourceName: "MangaBuddy UK", format: formatOf(t.kind).format });
  });
  for (const t of adult ? [] : wc.slice(0, 8)) {
    if (!known([t.title])) add({ key: `wc-${t.id}`, title: t.title, cover: t.cover, year: null, sourceName: "WeebCentral", format: "MANGA" });
  }
  return hits;
}

const bakaHit = (t: BakaTitle): ExternalHit => ({ key: `mb-${t.id}`, title: t.title, cover: t.cover, year: t.year, sourceName: "MangaBaka", format: formatOf(t.type).format, score: t.score, anilistId: t.anilistId });

/** A row of the search box's list. */
export type Suggestion = Omit<QuickHit, "id"> & { id: MediaId };

/**
 * More titles for the search box, for names AniList has few or no matches for: MangaBaka's, and when it has none
 * MangaBuddy's and MangaDex's. One that is on AniList after all (found under another name) has its AniList id.
 */
export async function suggestExternal(q: string): Promise<Suggestion[]> {
  const row = (h: ExternalHit, status: string | null = null): Suggestion => ({ ...h, id: h.anilistId ?? h.key, type: "MANGA", status });
  const baka = await searchBaka(q, 20).catch(() => null);
  const all = (baka ?? []).filter((t) => matchesSearch(q, t.title, t.names));
  // The ones with the very words in a name, when there are any: it also answers with look-alikes.
  const same = all.filter((t) => t.names.some((n) => norm(n).includes(norm(q))));
  if (all.length) return (same.length ? same : all).slice(0, 8).map((t) => row(bakaHit(t), t.status));
  const [bd, md] = await Promise.all([mangabuddy.searchTitles(q).catch(() => []), mangadex.searchTitles(q).catch(() => [])]);
  const rows = [
    ...bd
      .filter((t) => !t.is_adult && matchesSearch(q, t.name, names(t.alt_names)))
      .map((t) => row({ key: `bd-${t.id}`, title: t.name, cover: bdCover(t.cover), year: yearOf(t.release_date), sourceName: "MangaBuddy", format: formatOf(names(t.genres).find((g) => /manhwa|manhua/i.test(g))).format }, status(t.status))),
    ...md
      .filter((t) => matchesSearch(q, t.title, t.altTitles))
      .map((t) => row({ key: `md-${t.id}`, title: t.title, cover: t.cover, year: t.year, sourceName: "MangaDex", format: formatOf(null, t.originalLanguage).format, anilistId: t.anilistId }, status(t.status))),
  ];
  // MangaBaka too busy to answer isn't "no such title".
  if (!baka && !rows.length) throw new Error("MangaBaka didn't answer");
  return rows.filter((h, i) => rows.findIndex((o) => norm(o.title) === norm(h.title)) === i).slice(0, 8);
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
  q?: string; formats: string[]; status?: string; genres: string[]; exclude: string[]; country?: string; minScore?: number; maxScore?: number;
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
  const not = bakaTerms(b.exclude);
  return {
    types: b.formats.length ? b.formats.map((f) => BAKA_TYPE[f]).filter(Boolean) : b.country && BAKA_COUNTRY[b.country] ? [BAKA_COUNTRY[b.country]] : [],
    status: b.status ? BAKA_STATUS[b.status] : undefined,
    ...bakaTerms(b.genres),
    genresNot: not.genres,
    tagsNot: not.tags,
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
  // The sites' own searches know nothing of genre, status, year, type, tag or score: only a search by name alone (or for novels) asks them.
  const filtered = (b.formats.length && b.formats.join() !== "NOVEL") || b.genres.some((g) => g !== ADULT_GENRE) || b.exclude.length || b.country || b.minScore || b.maxScore || b.status || b.yearFrom || b.yearTo;
  if (b.q && b.page === 1 && !filtered) return { hits: await searchExternal(b.q, b.novel, onAniList, b.adult, titles), hasNext: baka.hasNext };
  const hits: ExternalHit[] = [];
  for (const t of titles) {
    // Filtering without a name: anything MangaBaka links to AniList is on AniList's own pages.
    if (t.anilistId || t.names.some((n) => onAniList.has(nameKey(n, t.type === "novel")))) continue;
    hits.push(bakaHit(t));
  }
  return { hits, hasNext: baka.hasNext };
}
