// Extra metadata for the watch and detail pages: per-episode titles,
// synopses and stills, artwork, and the full character list with voice actors.
// Server components only. Episode data and fan artwork come from ani.zip, which
// maps AniList ids to TVDB / fanart.tv; characters come from AniList.

import { plainText, type MediaDetail } from "./anilist";
import { anilistQuery } from "./anilist-cache";
import { cached } from "./cache";

export type EpisodeMeta = {
  number: number;
  title?: string;
  overview?: string;
  image?: string;
  airDate?: string;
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
    type?: string | null;
  };
};

/** The same show or manga's id on other database sites, where known. */
export type SiteIds = { mal?: number | null; kitsu?: number | null; anidb?: number | null; animeplanet?: string | null };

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

/** Anime ids on MyAnimeList, Kitsu, AniDB and Anime-Planet (from ani.zip's mappings). */
export async function getSiteIds(id: number, idMal?: number | null): Promise<SiteIds> {
  const m = (await aniZip(id))?.mappings;
  return {
    mal: m?.mal_id ?? idMal ?? null,
    kitsu: m?.kitsu_id ?? null,
    anidb: m?.anidb_id ?? null,
    animeplanet: m?.animeplanet_id != null ? String(m.animeplanet_id) : null,
  };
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
  const url = `https://api.themoviedb.org/3${path}${v4 ? "" : `${path.includes("?") ? "&" : "?"}api_key=${key}`}`;
  const res = await fetch(url, {
    headers: v4 ? { Authorization: `Bearer ${key}`, Accept: "application/json" } : { Accept: "application/json" },
    next: { revalidate: 86400 },
    signal: AbortSignal.timeout(8_000),
  }).catch(() => null);
  return res?.ok ? ((await res.json().catch(() => null)) as T | null) : null;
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
export function getShowArt(m: MediaDetail): Promise<{ backdrop: string | null; logo: string | null }> {
  return cached(`showart:v7:${m.id}`, { fresh: 86400, freshFor: (a) => (a.logo ? 86400 : 3600), keep: 7 * 86400 }, () =>
    getHeroArt(m.id, !!m.title.english, {
      names: [m.title.english, m.title.romaji].filter((t): t is string => !!t),
      year: m.seasonYear ?? null,
      movie: m.format === "MOVIE",
    }),
  );
}

/** Episode titles, synopses, stills and air dates, keyed by episode number. */
export function getEpisodeMeta(m: MediaDetail): Promise<Record<number, EpisodeMeta>> {
  // The raw ani.zip answer for a long show is 2 MB and never cached, so without this every watch
  // page would download and parse it again. The useful part (titles, stills, synopses) is far
  // smaller, so keep that instead.
  return cached(
    `epmeta:${m.id}`,
    {
      fresh: 21600,
      keep: 7 * 86400,
      freshFor: (r) => (Object.keys(r).length ? 21600 : 600),
      persist: (r) => {
        const n = Object.keys(r).length;
        return n > 0 && JSON.stringify(r).length < 900_000;
      },
    },
    () => extractEpisodeMeta(m),
  );
}

async function extractEpisodeMeta(m: MediaDetail): Promise<Record<number, EpisodeMeta>> {
  const out: Record<number, EpisodeMeta> = {};

  // AniList's own streaming episodes ("Episode 3 - Title") as a fallback.
  for (const s of m.streamingEpisodes ?? []) {
    const match = /^Episode\s+(\d+)\s*[-:]\s*(.+)$/i.exec(s.title);
    if (match) out[Number(match[1])] = { number: Number(match[1]), title: match[2], image: s.thumbnail };
  }

  const z = await aniZip(m.id);
  for (const [key, e] of Object.entries(z?.episodes ?? {})) {
    const n = Number(e.episode ?? e.episodeNumber ?? key);
    if (!Number.isInteger(n) || n < 1) continue;
    const t = e.title ?? {};
    out[n] = {
      number: n,
      title: t.en || t["x-jat"] || t.ja || out[n]?.title,
      overview: (e.overview || e.summary || undefined)?.trim(),
      image: e.image || out[n]?.image,
      airDate: e.airDateUtc || e.airdate || e.airDate || undefined,
    };
  }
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
