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

/** The show's title logo from TMDB: English first, else one with no language (usually the same art), or null. */
async function englishLogo(tmdbId: string, movie: boolean): Promise<string | null> {
  const data = await tmdb<{ logos?: { file_path: string; iso_639_1: string | null }[] }>(
    `/${movie ? "movie" : "tv"}/${tmdbId}/images?include_image_language=en,null`,
  );
  // TMDB lists the best-voted logo first.
  const usable = (data?.logos ?? []).filter((l) => /\.(png|svg)$/i.test(l.file_path));
  const logo = usable.find((l) => l.iso_639_1 === "en") ?? usable.find((l) => !l.iso_639_1);
  return logo ? `https://image.tmdb.org/t/p/w500${logo.file_path.replace(/\.svg$/i, ".png")}` : null;
}

const plain = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/**
 * A show's TMDB id by title, for new shows ani.zip hasn't mapped yet: an exact title match
 * (English or romaji) of an animated show from about the right year.
 */
async function findTmdb(names: string[], year: number | null, movie: boolean): Promise<string | null> {
  const wanted = new Set(names.map(plain));
  for (const name of names) {
    const data = await tmdb<{ results?: { id: number; name?: string; title?: string; original_name?: string; original_title?: string; first_air_date?: string; release_date?: string; genre_ids?: number[] }[] }>(
      `/search/${movie ? "movie" : "tv"}?query=${encodeURIComponent(name)}`,
    );
    const hit = (data?.results ?? []).find((r) => {
      const titles = [r.name, r.title, r.original_name, r.original_title].filter((t): t is string => !!t);
      const y = Number((r.first_air_date ?? r.release_date ?? "").slice(0, 4)) || null;
      return titles.some((t) => wanted.has(plain(t))) && (r.genre_ids ?? []).includes(16) && (!year || !y || Math.abs(y - year) <= 1);
    });
    if (hit) return String(hit.id);
  }
  return null;
}

/**
 * Hero art: TVDB's top-rated 1080p background (sharper and better framed than AniList's banner
 * strip) and a transparent title logo from TMDB. ani.zip maps most shows to TMDB; new ones are
 * looked up there by title. TVDB's logo doesn't say its language and is often Japanese, so it's
 * only used for shows with no English title (the others show their title as text when TMDB has
 * no logo). Either may be null.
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
    : lookup
      ? await findTmdb(lookup.names, lookup.year, movie)
      : null;
  const english = tmdbId ? await englishLogo(tmdbId, movie) : null;
  const tvdb = find("clearlogo");
  // Some "clearlogos" are old JPEG icons with a solid background; only PNGs are see-through.
  const fallback = !hasEnglishTitle && tvdb && /\.png$/i.test(tvdb) ? tvdb : null;
  return { backdrop: find("fanart"), logo: english ?? fallback };
}

/**
 * Pixel size of a JPEG, PNG or WebP image, read from the first 64 KB of the file instead of
 * downloading all of it. Null if it can't be read.
 */
export async function imageSize(url: string): Promise<{ w: number; h: number } | null> {
  try {
    const res = await fetch(url, { headers: { Range: "bytes=0-65535" }, next: { revalidate: 86400 }, signal: AbortSignal.timeout(6_000) });
    if (!res.ok) return null;
    const b = new Uint8Array(await res.arrayBuffer());
    const u16 = (i: number) => (b[i] << 8) | b[i + 1];
    const u32 = (i: number) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
    // PNG: width and height sit in the IHDR chunk.
    if (b[0] === 0x89 && b[1] === 0x50) return { w: u32(16), h: u32(20) };
    // WebP (lossy VP8 / lossless VP8L / extended VP8X).
    if (b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) {
      const kind = String.fromCharCode(b[12], b[13], b[14], b[15]);
      if (kind === "VP8 ") return { w: ((b[27] << 8) | b[26]) & 0x3fff, h: ((b[29] << 8) | b[28]) & 0x3fff };
      if (kind === "VP8L") return { w: 1 + (((b[22] & 0x3f) << 8) | b[21]), h: 1 + (((b[24] & 0xf) << 10) | (b[23] << 2) | ((b[22] & 0xc0) >> 6)) };
      if (kind === "VP8X") return { w: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)), h: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)) };
      return null;
    }
    // JPEG: walk the markers to the first start-of-frame.
    if (b[0] !== 0xff || b[1] !== 0xd8) return null;
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null;
      const marker = b[i + 1];
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { w: u16(i + 7), h: u16(i + 5) };
      }
      i += 2 + u16(i + 2);
    }
    return null;
  } catch {
    return null;
  }
}

/** Episode titles, synopses, stills and air dates, keyed by episode number. */
export async function getEpisodeMeta(m: MediaDetail): Promise<Record<number, EpisodeMeta>> {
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
