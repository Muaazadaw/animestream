// Extra metadata for the watch and detail pages: per-episode titles,
// synopses and stills, artwork, and the full character list with voice actors.
// Server components only. Episode data and fan artwork come from ani.zip, which
// maps AniList ids to TVDB / fanart.tv; characters come from AniList.

import { plainText, type MediaDetail } from "./anilist";
import { anilistQuery } from "./anilist-cache";
import { BUILDING, cached, peekCache } from "./cache";
import { lineUp, lineUpOwn, midday, ownNumbers, withDatesOf, type Dated, type Entry } from "./episode-match";
import { relayJson } from "./relay";

export type EpisodeMeta = {
  number: number;
  title?: string;
  overview?: string;
  image?: string;
  airDate?: string;
  /** Minutes, when the source knows this episode's own length. */
  runtime?: number;
};

export type Artwork = { url: string; kind: "Poster" | "Banner" | "Fanart" | "Still" | "Character" };

type AniZip = {
  episodes?: Record<
    string,
    {
      episode?: string;
      episodeNumber?: number;
      title?: Record<string, string | null> | null;
      overview?: string | null;
      summary?: string | null;
      image?: string | null;
      airdate?: string | null;
      airDate?: string | null;
      airDateUtc?: string | null;
    }
  >;
  images?: { coverType?: string; url?: string }[];
  mappings?: {
    mal_id?: number | null;
    kitsu_id?: number | null;
    anidb_id?: number | null;
    animeplanet_id?: string | number | null;
    themoviedb_id?: string | number | null;
    thetvdb_id?: number | null;
    imdb_id?: string | null;
    anisearch_id?: number | null;
    livechart_id?: number | null;
    type?: string | null;
  };
};

/** The same show or manga's id on other database sites, where known. */
export type SiteIds = {
  mal?: number | null;
  kitsu?: number | null;
  anidb?: number | null;
  animeplanet?: string | null;
  tvdb?: number | null;
  tmdb?: string | null;
  tmdbMovie?: boolean;
  imdb?: string | null;
  anisearch?: number | null;
  livechart?: number | null;
};

/** ani.zip's mappings, episode details and artwork for a show. Fresh for 6 hours; a long
 * series' answer (hundreds of KB) is kept in memory only, not in Redis. */
function aniZip(id: number): Promise<AniZip | null> {
  return cached(
    `anizip:${id}`,
    { fresh: 21600, keep: 3 * 86400, freshFor: (z) => (z ? 21600 : 600), persist: (z) => !!z && JSON.stringify(z).length < 150_000 },
    async () => {
      try {
        const res = await fetch(`https://api.ani.zip/mappings?anilist_id=${id}`, { next: { revalidate: 21600 }, signal: AbortSignal.timeout(8_000) });
        return res.ok ? ((await res.json()) as AniZip) : null;
      } catch {
        return null;
      }
    },
  );
}

/**
 * Anime ids on MyAnimeList, Kitsu, AniDB, Anime-Planet, TheTVDB, TMDB, IMDB, aniSearch and LiveChart. ani.zip's mappings
 * first; with the show itself (`m`) the TVDB / IMDB ids a new show lacks there are filled in from TVMaze, and TMDB's
 * id from either of those through TMDB's own lookup. Whatever is still unknown is left out (the page links a search).
 */
export async function getSiteIds(id: number, idMal?: number | null, m?: MediaDetail): Promise<SiteIds> {
  const map = (await aniZip(id))?.mappings;
  const ids: SiteIds = {
    mal: map?.mal_id ?? idMal ?? null,
    kitsu: map?.kitsu_id ?? null,
    anidb: map?.anidb_id ?? null,
    animeplanet: map?.animeplanet_id != null ? String(map.animeplanet_id) : null,
    tvdb: map?.thetvdb_id ?? null,
    tmdb: map?.themoviedb_id != null ? String(map.themoviedb_id) : null,
    tmdbMovie: map?.type === "MOVIE",
    imdb: map?.imdb_id ?? null,
    anisearch: map?.anisearch_id ?? null,
    livechart: map?.livechart_id ?? null,
  };
  if (m && map?.type !== "MOVIE" && (!ids.tvdb || !ids.imdb)) {
    const show = await findTvMaze(m, { tvdb: ids.tvdb, imdb: ids.imdb }).catch(() => null);
    const ext = show ? await tvmaze<{ externals?: { thetvdb?: number | null; imdb?: string | null } }>(`/shows/${show}`) : null;
    ids.tvdb ??= ext?.externals?.thetvdb ?? null;
    ids.imdb ??= ext?.externals?.imdb ?? null;
  }
  if (!ids.tmdb && (ids.imdb || ids.tvdb)) {
    const found = ids.imdb
      ? await tmdb<{ tv_results?: { id: number }[] }>(`/find/${encodeURIComponent(ids.imdb)}?external_source=imdb_id`)
      : await tmdb<{ tv_results?: { id: number }[] }>(`/find/${ids.tvdb}?external_source=tvdb_id`);
    const hit = found?.tv_results?.[0]?.id;
    if (hit) ids.tmdb = String(hit);
  }
  return ids;
}

/** MyAnimeList's score for an anime (Jikan, cached), or null when it has none or Jikan can't be reached. */
export function getMalScore(malId: number): Promise<number | null> {
  return cached(
    `malscore:${malId}`,
    { fresh: 12 * 3600, keep: 3 * 86400, freshFor: (v) => (v ? 12 * 3600 : 1800), persist: (v) => v != null },
    async () => {
      const res = await fetch(`https://api.jikan.moe/v4/anime/${malId}`, { next: { revalidate: 43200 }, signal: AbortSignal.timeout(5_000) }).catch(() => null);
      const data = res?.ok ? ((await res.json().catch(() => null)) as { data?: { score?: number | null } } | null) : null;
      return typeof data?.data?.score === "number" ? data.data.score : null;
    },
  ).catch(() => null);
}

/** Manga ids on MyAnimeList and Kitsu (Kitsu looked up through the MyAnimeList id). */
export async function getMangaSiteIds(idMal?: number | null): Promise<SiteIds> {
  if (!idMal) return {};
  const res = await fetch(
    `https://kitsu.io/api/edge/mappings?filter[externalSite]=myanimelist/manga&filter[externalId]=${idMal}&include=item`,
    { headers: { Accept: "application/vnd.api+json" }, next: { revalidate: 86400 }, signal: AbortSignal.timeout(8_000) },
  ).catch(() => null);
  const data = res?.ok ? ((await res.json().catch(() => null)) as { included?: { type: string; id: string }[] } | null) : null;
  const kitsu = Number(data?.included?.find((i) => i.type === "manga")?.id) || null;
  return { mal: idMal, kitsu };
}

/** A TMDB v3 request (TMDB_API_KEY: a v3 key or a v4 read token), or null without a key or on failure. */
async function tmdb<T>(path: string): Promise<T | null> {
  const key = process.env.TMDB_API_KEY;
  if (!key) return null;
  const v4 = key.length > 40;
  // The relay (its own cache) and TMDB itself are asked at once and the first answer wins, so a slow or sleeping relay never
  // holds the page up. (An older relay without this job answers something else, so only a { tmdb } answer counts.)
  const direct = async (): Promise<T | null> => {
    const url = `https://api.themoviedb.org/3${path}${v4 ? "" : `${path.includes("?") ? "&" : "?"}api_key=${key}`}`;
    const res = await fetch(url, {
      headers: v4 ? { Authorization: `Bearer ${key}`, Accept: "application/json" } : { Accept: "application/json" },
      next: { revalidate: 86400 },
      signal: AbortSignal.timeout(8_000),
    }).catch(() => null);
    return res?.ok ? ((await res.json().catch(() => null)) as T | null) : null;
  };
  const relay = async (): Promise<T | null> => (await relayJson<{ tmdb?: T }>("/tmdb", { path, key }, 6_000).catch(() => null))?.tmdb ?? null;
  return new Promise((resolve) => {
    let left = 2;
    for (const ask of [relay, direct]) {
      ask().then((v) => (v ? resolve(v) : --left || resolve(null)), () => --left || resolve(null));
    }
  });
}

type TmdbImage = { file_path: string; iso_639_1: string | null; width: number; vote_average?: number };

/**
 * The show's art from TMDB in one request: its title logo (English first, else one with no
 * language, usually the same art) and its best wide backdrop without text, at full size
 * (1920–3840 px, far sharper than AniList's 400 px-tall banners). Either may be null.
 */
async function tmdbArt(tmdbId: string, movie: boolean): Promise<{ logo: string | null; backdrop: string | null }> {
  const data = await tmdb<{ logos?: TmdbImage[]; backdrops?: TmdbImage[] }>(
    `/${movie ? "movie" : "tv"}/${tmdbId}/images?include_image_language=en,null`,
  );
  // TMDB lists the best-voted images first.
  const usable = (data?.logos ?? []).filter((l) => /\.(png|svg)$/i.test(l.file_path));
  const logo = usable.find((l) => l.iso_639_1 === "en") ?? usable.find((l) => !l.iso_639_1);
  const backdrops = (data?.backdrops ?? []).filter((b) => !b.iso_639_1 && b.width >= 1280);
  const backdrop = backdrops.find((b) => b.width >= 1920) ?? backdrops[0];
  return {
    logo: logo ? `https://image.tmdb.org/t/p/w500${logo.file_path.replace(/\.svg$/i, ".png")}` : null,
    backdrop: backdrop ? `https://image.tmdb.org/t/p/original${backdrop.file_path}` : null,
  };
}

const plain = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/**
 * The title without a season label: "The Ramparts of Ice Season 2", "Koori no Jouheki 2nd
 * Season", "… Part 2", "… Cour 2", "… II" → the show's own title. TMDB keeps every season under
 * one show, so a later season's AniList title finds nothing there. Null when there's no label.
 */
function withoutSeason(name: string): string | null {
  const base = name
    .replace(/[\s:,-]*(?:(?:season|part|cour)\s*\d+|\d+(?:st|nd|rd|th)\s+(?:season|part|cour)|(?:the\s+)?(?:final|last)\s+season|ii+)\s*$/i, "")
    .trim();
  return base && base !== name.trim() ? base : null;
}

type TmdbResult = { id: number; name?: string; title?: string; original_name?: string; original_title?: string; first_air_date?: string; release_date?: string; genre_ids?: number[] };

/**
 * A show's TMDB id by title, for shows ani.zip hasn't mapped: an exact title match (English or
 * romaji) of an animated show from about the right year. For a later season the title without its
 * season label, or before a colon, is tried next, matching a show that started that year or before.
 */
async function findTmdb(names: string[], year: number | null, movie: boolean): Promise<string | null> {
  const search = async (wanted: Set<string>, query: string, yearOk: (y: number | null) => boolean) => {
    const data = await tmdb<{ results?: TmdbResult[] }>(`/search/${movie ? "movie" : "tv"}?query=${encodeURIComponent(query)}`);
    return (data?.results ?? []).find((r) => {
      const titles = [r.name, r.title, r.original_name, r.original_title].filter((t): t is string => !!t);
      const y = Number((r.first_air_date ?? r.release_date ?? "").slice(0, 4)) || null;
      return titles.some((t) => wanted.has(plain(t))) && (r.genre_ids ?? []).includes(16) && yearOk(y);
    });
  };
  const exact = new Set(names.map(plain));
  for (const name of names) {
    const hit = await search(exact, name, (y) => !year || !y || Math.abs(y - year) <= 1);
    if (hit) return String(hit.id);
  }
  if (movie) return null;
  // Then the title before a colon, for arcs and later parts filed under the show ("TOUGEN ANKI:
  // Nikko Kegon Falls Arc" is TMDB's "Tougen Anki").
  const beforeColon = (n: string) => (/:\s/.test(n) ? n.split(/:\s/)[0].trim() : null);
  const bases = [
    ...new Set([...names.map(withoutSeason), ...names.map(beforeColon)].filter((b): b is string => !!b && b.length >= 3)),
  ];
  const wanted = new Set(bases.map(plain));
  for (const base of bases) {
    const hit = await search(wanted, base, (y) => !year || !y || (y <= year && year - y <= 15));
    if (hit) return String(hit.id);
  }
  return null;
}

const PREQUEL_QUERY = `query ($id: Int) { Media(id: $id, type: ANIME) { relations { edges { relationType node { id type format } } } } }`;

/**
 * The TMDB id of an earlier season or part: AniList's prequel links followed back (a few steps
 * at most) to one ani.zip maps to TMDB. Later parts are often filed under the original show
 * there ("STEEL BALL RUN JoJo's Bizarre Adventure" is TMDB's "JoJo's Bizarre Adventure").
 */
async function prequelTmdb(id: number): Promise<string | null> {
  let cur = id;
  for (let hop = 0; hop < 6; hop++) {
    type Edge = { relationType: string; node: { id: number; type: string; format: string | null } };
    const data = await anilistQuery<{ Media?: { relations?: { edges?: Edge[] } } }>(
      { query: PREQUEL_QUERY, variables: { id: cur } },
      { ttl: 86400 },
    ).catch(() => null);
    const prev = data?.Media?.relations?.edges?.find((e) => e.relationType === "PREQUEL" && e.node.type === "ANIME" && e.node.format !== "MOVIE")?.node.id;
    if (!prev) return null;
    const z = await aniZip(prev);
    if (z?.mappings?.themoviedb_id && z.mappings.type !== "MOVIE") return String(z.mappings.themoviedb_id);
    cur = prev;
  }
  return null;
}

/**
 * Art lent by the franchise for a title with none of its own (a special, OVA or movie): walks back through the
 * prequels (else the parent show), nearest first, and takes the first one that has a title logo, so a special shows
 * the logo of the season before it, or the original's if that has none.
 */
async function lentArt(id: number): Promise<{ backdrop: string | null; logo: string | null } | null> {
  type Edge = { relationType: string; node: { id: number; type: string } };
  const seen = new Set([id]);
  let cur = id;
  for (let hop = 0; hop < 6; hop++) {
    const data = await anilistQuery<{ Media?: { relations?: { edges?: Edge[] } } }>(
      { query: PREQUEL_QUERY, variables: { id: cur } },
      { ttl: 86400 },
    ).catch(() => null);
    const edges = (data?.Media?.relations?.edges ?? []).filter((e) => e.node.type === "ANIME" && !seen.has(e.node.id));
    const prev = (edges.find((e) => e.relationType === "PREQUEL") ?? edges.find((e) => e.relationType === "PARENT"))?.node.id;
    if (!prev) return null;
    seen.add(prev);
    const art = await getHeroArt(prev, true).catch(() => null);
    if (art?.logo) return art;
    cur = prev;
  }
  return null;
}

/**
 * Hero art: a wide, sharp background, TMDB's best textless backdrop or else TVDB's top-rated
 * 1080p one (both far sharper than AniList's banner strip), and a transparent title logo from
 * TMDB. ani.zip maps most shows to TMDB; new ones are looked up there by title, then through
 * their prequels (a later part filed under the original show). TVDB's logo
 * doesn't say its language and is often Japanese, so it's only used for shows with no English
 * title (the others show their title as text when TMDB has no logo). Either may be null.
 */
export async function getHeroArt(
  id: number,
  hasEnglishTitle: boolean,
  lookup?: { names: string[]; year: number | null; movie: boolean },
): Promise<{ backdrop: string | null; logo: string | null }> {
  const z = await aniZip(id);
  const find = (type: string) => z?.images?.find((i) => i.coverType?.toLowerCase() === type)?.url ?? null;
  const movie = z?.mappings?.type ? z.mappings.type === "MOVIE" : !!lookup?.movie;
  const tmdbId = z?.mappings?.themoviedb_id
    ? String(z.mappings.themoviedb_id)
    : ((lookup ? await findTmdb(lookup.names, lookup.year, movie) : null) ?? (movie ? null : await prequelTmdb(id)));
  const tmdbImages = tmdbId ? await tmdbArt(tmdbId, movie) : { logo: null, backdrop: null };
  const tvdb = find("clearlogo");
  // Some "clearlogos" are old JPEG icons with a solid background; only PNGs are see-through.
  const fallback = !hasEnglishTitle && tvdb && /\.png$/i.test(tvdb) ? tvdb : null;
  return { backdrop: tmdbImages.backdrop ?? find("fanart"), logo: tmdbImages.logo ?? fallback };
}

/**
 * A show's wide backdrop and English title logo (see getHeroArt), cached for a day. An answer
 * without a logo is looked up again after an hour: it may only mean a lookup failed (AniList,
 * ani.zip or TMDB down for a moment), and that shouldn't stick for days.
 */
type ShowArt = { backdrop: string | null; logo: string | null };

export async function getShowArt(m: Pick<MediaDetail, "id" | "title" | "seasonYear" | "format">): Promise<ShowArt> {
  // v10: v9 held answers stored by builds that had no TMDB key, so every one of them says "no logo"
  // for shows that do have one. A new name drops them without anyone having to delete anything.
  const key = `showart:v10:${m.id}`;
  const opts = { fresh: 86400, freshFor: (a: ShowArt) => (a.logo ? 86400 : 3600), keep: 7 * 86400 };
  const hasKey = !!process.env.TMDB_API_KEY?.trim();

  const lookUp = async (): Promise<ShowArt> => {
    const art = await getHeroArt(m.id, !!m.title.english, {
      names: [m.title.english, m.title.romaji].filter((t): t is string => !!t),
      year: m.seasonYear ?? null,
      movie: m.format === "MOVIE",
    });
    if (art.logo && art.backdrop) return art;
    // A lookup that came back short (TMDB slow or down for a moment) keeps the logo and backdrop found before.
    const before = await peekCache<ShowArt>(key, opts.keep).catch(() => null);
    const own = { backdrop: art.backdrop ?? before?.backdrop ?? null, logo: art.logo ?? before?.logo ?? null };
    if (own.logo) return own;
    // No logo of its own (a special, OVA or movie): the earlier season's.
    const lent = await lentArt(m.id);
    return { backdrop: own.backdrop ?? lent?.backdrop ?? null, logo: lent?.logo ?? null };
  };

  // `next build` writes its answer into the deployed HTML, where it stays until the page is
  // re-rendered. With the key present the art is looked up now, because a stored answer may be one
  // of those key-less "no logo" results; without it, only an answer that does have a logo is
  // trusted, and the page's own guard keeps such a render out of the static HTML.
  if (BUILDING) {
    const stored = hasKey ? null : await peekCache<ShowArt>(key, opts.keep).catch(() => null);
    if (stored?.logo) return stored;
    return hasKey ? lookUp() : { backdrop: stored?.backdrop ?? null, logo: null };
  }

  // Without the TMDB key (a local run) there's nothing to look up: use what the Worker found, never overwrite it with blanks.
  if (!hasKey) return (await peekCache<ShowArt>(key, opts.keep)) ?? { backdrop: null, logo: null };
  return cached(key, opts, lookUp);
}

/** Whether every aired episode has a title and a still. */
function complete(meta: Record<number, EpisodeMeta>, m: MediaDetail): boolean {
  const aired = airedCount(m);
  if (aired < 1) return true;
  for (let n = 1; n <= Math.min(aired, 400); n++) if (!meta[n]?.title || !meta[n]?.image) return false;
  return true;
}

/**
 * Episode titles, synopses, stills and air dates, keyed by episode number. A full answer is kept 6 hours (24 once the
 * show has finished); an empty or partial one only 10 minutes, so episodes that air later, and sources that were
 * down, are looked up again soon without a redeploy.
 */
export function getEpisodeMeta(m: MediaDetail): Promise<Record<number, EpisodeMeta>> {
  // The raw ani.zip answer for a long show is 2 MB and never cached, so without this every watch
  // page would download and parse it again. The useful part (titles, stills, synopses) is far
  // smaller, so keep that instead.
  return cached(
    // v3: v2 matched seasons by length, so a second cour could have the next season's names.
    `epmeta:v3:${m.id}`,
    {
      fresh: 21600,
      keep: 7 * 86400,
      freshFor: (r) => (!Object.keys(r).length || !complete(r, m) ? 600 : m.status === "FINISHED" ? 86400 : 21600),
      persist: (r) => {
        const n = Object.keys(r).length;
        return n > 0 && JSON.stringify(r).length < 900_000;
      },
    },
    () => extractEpisodeMeta(m),
  );
}

const SCHEDULE_QUERY = `query ($id: Int) { Media(id: $id, type: ANIME) { endDate { year month day } airingSchedule(perPage: 150) { nodes { episode airingAt } } } }`;

type TmdbSeason = { season_number: number; episode_count: number; air_date?: string | null };
type TmdbEpisode = { episode_number: number; name?: string; overview?: string; still_path?: string | null; air_date?: string | null; runtime?: number | null };

type Named = EpisodeMeta & Dated;

/** The entry's episodes on TMDB, which keeps every season under one show: the seasons that ran while it did, then by date. */
async function tmdbEpisodes(tmdbId: string, entry: Entry): Promise<Map<number, Named>> {
  const show = await tmdb<{ seasons?: TmdbSeason[] }>(`/tv/${tmdbId}`);
  const dates = [entry.start, entry.end, ...entry.aired.values()].filter((d): d is number => !!d);
  if (!dates.length) return new Map();
  const from = Math.min(...dates) - 14 * 86_400_000;
  const to = Math.max(...dates) + 14 * 86_400_000;
  const all = (show?.seasons ?? []).filter((x) => x.episode_count > 0).sort((a, b) => a.season_number - b.season_number);
  // A season runs until the next one starts. Season 0, the specials, only matters to a special.
  const seasons = all.filter((x, i) => {
    if (x.season_number === 0) return !!entry.extra;
    const next = all[i + 1] ? midday(all[i + 1].air_date) : NaN;
    return !(midday(x.air_date) > to) && !(next < from);
  });
  // One that runs on through every season (One Piece): the newest, and TVMaze's short list for the rest.
  const wanted = seasons.slice(-6);
  const parts = await Promise.all(wanted.map((x) => tmdb<{ episodes?: TmdbEpisode[] }>(`/tv/${tmdbId}/season/${x.season_number}`)));
  return lineUp(
    parts.flatMap((part, i) =>
      (part?.episodes ?? []).map((e) => ({
        season: wanted[i].season_number,
        number: e.episode_number,
        title: named(e.name),
        overview: e.overview?.trim() || undefined,
        image: e.still_path ? `https://image.tmdb.org/t/p/w780${e.still_path}` : undefined,
        airDate: e.air_date || undefined,
        runtime: e.runtime || undefined,
      })),
    ),
    entry,
  );
}

/** A title, unless it only says which number the episode has (in that database's count, which may not be ours). */
const named = (title: string | null | undefined) => (/^(episode|ep\.?)\s*#?\d+$/i.test(title?.trim() ?? "") ? undefined : title?.trim() || undefined);

type TvMazeShow = { id: number; name: string; premiered?: string | null };
type TvMazeEpisode = {
  season: number;
  number: number | null;
  name?: string;
  airdate?: string;
  runtime?: number | null;
  summary?: string | null;
  image?: { medium?: string; original?: string } | null;
};

/** A TVMaze request (free, no key), or null on failure. */
async function tvmaze<T>(path: string): Promise<T | null> {
  const res = await fetch(`https://api.tvmaze.com${path}`, { next: { revalidate: 3600 }, signal: AbortSignal.timeout(6_000) }).catch(() => null);
  return res?.ok ? ((await res.json().catch(() => null)) as T | null) : null;
}

/**
 * The show on TVMaze: by TVDB or IMDB id when ani.zip maps them, else by title (an animated show that premiered
 * about when this entry started, or earlier for a later season filed under the original show).
 */
async function findTvMaze(m: MediaDetail, ids: { tvdb?: number | null; imdb?: string | null }): Promise<number | null> {
  if (ids.tvdb) {
    const hit = await tvmaze<TvMazeShow>(`/lookup/shows?thetvdb=${ids.tvdb}`);
    if (hit?.id) return hit.id;
  }
  if (ids.imdb) {
    const hit = await tvmaze<TvMazeShow>(`/lookup/shows?imdb=${encodeURIComponent(ids.imdb)}`);
    if (hit?.id) return hit.id;
  }
  const names = [m.title.english, m.title.romaji].filter((t): t is string => !!t);
  const year = m.seasonYear ?? m.startDate.year ?? null;
  const queries = [...new Set([...names, ...names.map(withoutSeason).filter((n): n is string => !!n)])];
  const wanted = new Set(queries.map(plain));
  for (const q of queries) {
    const found = await tvmaze<{ show: TvMazeShow }[]>(`/search/shows?q=${encodeURIComponent(q)}`);
    const hit = (found ?? []).find(({ show }) => {
      const y = Number((show.premiered ?? "").slice(0, 4)) || null;
      return wanted.has(plain(show.name)) && (!year || !y || (y <= year + 1 && year - y <= 15));
    });
    if (hit) return hit.show.id;
  }
  return null;
}

/** Episodes aired so far (or all of them, for a finished entry). */
const airedCount = (m: MediaDetail) => (m.nextAiringEpisode ? m.nextAiringEpisode.episode - 1 : (m.episodes ?? 0));

/** The entry's episodes on TVMaze, by date. */
async function tvmazeEpisodes(showId: number, entry: Entry): Promise<Map<number, Named>> {
  const list = (await tvmaze<TvMazeEpisode[]>(`/shows/${showId}/episodes${entry.extra ? "?specials=1" : ""}`)) ?? [];
  let specials = 0;
  return lineUp(
    list.map((e) => ({
      // A special has no number, and the season it came out in.
      season: e.number == null ? 0 : e.season,
      number: e.number ?? ++specials,
      title: named(e.name),
      overview: e.summary ? plainText(e.summary).trim() || undefined : undefined,
      image: e.image?.original || e.image?.medium || undefined,
      airDate: e.airdate || undefined,
      runtime: e.runtime || undefined,
    })),
    entry,
  );
}

/**
 * Episode titles, stills, synopses, air dates and lengths: TMDB, then TVMaze (which has them for shows the others
 * don't, e.g. new ONAs), then ani.zip, then AniList's streaming list: each only fills gaps. The first two hold whole
 * shows, so their episodes are matched to this entry's by date (lib/episode-match.ts). A source that fails or is slow
 * is skipped, never waited on long.
 */
async function extractEpisodeMeta(m: MediaDetail): Promise<Record<number, EpisodeMeta>> {
  const out: Record<number, EpisodeMeta> = {};
  const fill = (n: number, e: Partial<EpisodeMeta>) => {
    const cur = out[n] ?? { number: n };
    out[n] = {
      number: n,
      title: cur.title || e.title || undefined,
      overview: cur.overview || e.overview || undefined,
      image: cur.image || e.image || undefined,
      airDate: cur.airDate || e.airDate || undefined,
      runtime: cur.runtime || e.runtime || undefined,
    };
  };

  // 1. AniList: when each episode aired.
  const schedule = await anilistQuery<{ Media?: { endDate?: MediaDetail["startDate"]; airingSchedule?: { nodes?: { episode: number; airingAt: number }[] } } }>(
    { query: SCHEDULE_QUERY, variables: { id: m.id } },
    { ttl: 3600 },
  ).catch(() => null);
  const aired = new Map((schedule?.Media?.airingSchedule?.nodes ?? []).map((n) => [n.episode, n.airingAt * 1000]));
  // Only whole dates: a month alone would match some other season's episode.
  const day = (d?: MediaDetail["startDate"]) => (d?.year && d.month && d.day ? midday(new Date(Date.UTC(d.year, d.month - 1, d.day)).toISOString()) : null);
  for (const [n, at] of aired) fill(n, { airDate: new Date(at).toISOString() });
  // ani.zip lists episodes by this entry's own numbers. Its `airDate` is the databases' date, `airdate` often AniList's.
  const z = await aniZip(m.id);
  const own = Object.entries(z?.episodes ?? {}).flatMap(([key, e]) => (/^\d+$/.test(key) ? [{ ...e, season: 1, number: Number(key), airDate: e.airDate ?? e.airdate }] : []));
  const entry = withDatesOf(own, {
    aired,
    start: day(m.startDate),
    end: day(schedule?.Media?.endDate),
    count: m.episodes ?? airedCount(m),
    minutes: m.duration,
    extra: ["OVA", "SPECIAL", "MUSIC"].includes(m.format ?? ""),
  });

  // 2. TMDB, for the titles and stills AniList doesn't have (ani.zip's mapping, else a title search).
  const movie = z?.mappings?.type ? z.mappings.type === "MOVIE" : m.format === "MOVIE";
  if (!movie) {
    const tmdbId = z?.mappings?.themoviedb_id
      ? String(z.mappings.themoviedb_id)
      : ((await findTmdb([m.title.english, m.title.romaji].filter((t): t is string => !!t), m.seasonYear ?? null, false)) ?? (await prequelTmdb(m.id)));
    if (tmdbId) for (const [n, e] of await tmdbEpisodes(tmdbId, entry).catch(() => [])) fill(n, e);
  }

  // 3. TVMaze: free, no key, with stills, titles, dates and lengths for shows that have no TMDB mapping (found by
  // TVDB / IMDB id from ani.zip, else by title). Skipped when everything is already filled.
  if (!movie && !complete(out, m)) {
    const id = await findTvMaze(m, { tvdb: z?.mappings?.thetvdb_id ?? null, imdb: z?.mappings?.imdb_id ?? null }).catch(() => null);
    if (id) for (const [n, e] of await tvmazeEpisodes(id, entry).catch(() => [])) fill(n, e);
  }

  // 4. ani.zip's own episode details.
  for (const [n, e] of lineUpOwn(own, entry)) {
    const t = e.title ?? {};
    fill(n, {
      title: named(t.en || t["x-jat"] || t.ja),
      overview: (e.overview || e.summary || undefined)?.trim(),
      image: e.image || undefined,
      airDate: e.airDateUtc || e.airDate || undefined,
    });
  }

  // 5. AniList's list of a streaming site's episodes, unless a name in it is another episode's by now.
  const site = [...ownNumbers(m.streamingEpisodes ?? [], entry.count)];
  const known = new Map(Object.values(out).map((e) => [plain(e.title ?? ""), e.number]));
  if (site.every(([n, s]) => (known.get(plain(s.title)) ?? n) === n)) for (const [n, s] of site) fill(n, { title: named(s.title), image: s.thumbnail });
  return out;
}

/** Posters, banners, fan art and episode stills for one show. */
export async function getArtwork(m: MediaDetail, episodes: Record<number, EpisodeMeta>): Promise<Artwork[]> {
  const seen = new Set<string>();
  const out: Artwork[] = [];
  const add = (url: string | null | undefined, kind: Artwork["kind"]) => {
    if (url && !seen.has(url)) {
      seen.add(url);
      out.push({ url, kind });
    }
  };

  add(m.coverImage.extraLarge ?? m.coverImage.large, "Poster");
  add(m.bannerImage, "Banner");
  const z = await aniZip(m.id);
  for (const img of z?.images ?? []) {
    const t = img.coverType?.toLowerCase();
    if (t === "poster") add(img.url, "Poster");
    else if (t === "banner") add(img.url, "Banner");
    else if (t === "fanart") add(img.url, "Fanart");
  }
  for (const e of Object.values(episodes)) add(e.image, "Still");
  for (const r of m.relations.edges) {
    if (r.node.type === "ANIME" && r.relationType !== "CHARACTER") add(r.node.coverImage.extraLarge, "Poster");
  }
  return out;
}

export type VoiceActor = { name: string; image: string | null; language: string };

export type Character = {
  id: number;
  name: string;
  native: string | null;
  image: string | null;
  role: string;
  description: string;
  voiceActors: { japanese: VoiceActor[]; english: VoiceActor[] };
};

type CharPage = {
  Media: {
    characters: {
      pageInfo: { hasNextPage: boolean };
      edges: {
        role: string;
        jp: { name: { full: string }; image: { medium: string | null }; languageV2: string }[];
        en: { name: { full: string }; image: { medium: string | null }; languageV2: string }[];
        node: {
          id: number;
          name: { full: string; native: string | null };
          image: { large: string | null; medium: string | null };
          description: string | null;
        };
      }[];
    };
  } | null;
};

/** Characters for the detail page (up to 50, best match first). */
export async function getCharacters(id: number): Promise<Character[]> {
  const out: Character[] = [];
  for (let page = 1; page <= 2; page++) {
    let chars: NonNullable<CharPage["Media"]>["characters"] | undefined;
    try {
      const data = await anilistQuery<CharPage>(
        {
          query: `query ($id: Int, $page: Int) {
          Media(id: $id) {
            characters(page: $page, perPage: 25, sort: [ROLE, RELEVANCE, ID]) {
              pageInfo { hasNextPage }
              edges {
                role
                jp: voiceActors(language: JAPANESE, sort: [RELEVANCE, ID]) { name { full } image { medium } languageV2 }
                en: voiceActors(language: ENGLISH, sort: [RELEVANCE, ID]) { name { full } image { medium } languageV2 }
                node { id name { full native } image { large medium } description(asHtml: false) }
              }
            }
          }
        }`,
          variables: { id, page },
        },
        { ttl: 86400 },
      );
      chars = data?.Media?.characters;
    } catch {
      break; // AniList is busy: show what we have rather than no page at all.
    }
    if (!chars) break;
    for (const e of chars.edges) {
      const va = (v: (typeof e.jp)[number]): VoiceActor => ({ name: v.name.full, image: v.image.medium, language: v.languageV2 });
      out.push({
        id: e.node.id,
        name: e.node.name.full,
        native: e.node.name.native,
        image: e.node.image.large ?? e.node.image.medium,
        role: e.role,
        // AniList hides spoilers in ~!...!~ and uses __bold__ markup.
        description: plainText(e.node.description)
          .replace(/~!([\s\S]*?)!~/g, "")
          .replace(/__(.+?)__/g, "$1")
          .trim(),
        voiceActors: { japanese: e.jp.map(va), english: e.en.map(va) },
      });
    }
    if (!chars.pageInfo.hasNextPage) break;
  }
  return out;
}
