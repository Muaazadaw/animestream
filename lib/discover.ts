// Discover: a deck of anime to flick through, either "For You" (AniList users' recommendations
// for what the viewer liked) or a random mood ("Adrenaline · Action and adventure"). Each card
// carries its wide art and title logo so the deck looks like the home page's hero.

import {
  getRecommendations,
  plainText,
  query,
  titleOf,
  type MediaCard,
} from "./anilist";
import { getHeroArt } from "./extras";

export type DiscoverItem = {
  id: number;
  title: string;
  /** Wide art for the big card. */
  banner: string | null;
  /** Tall art for the cards waiting their turn. */
  cover: string | null;
  logo: string | null;
  format: string | null;
  year: number | null;
  genres: string[];
  description: string;
  color: string | null;
};

export type DiscoverDeck = {
  label: string;
  sub: string;
  mood: string | null;
  items: DiscoverItem[];
};

export const MOODS: {
  id: string;
  label: string;
  sub: string;
  genres?: string[];
  tags?: string[];
}[] = [
  {
    id: "adrenaline",
    label: "Adrenaline",
    sub: "Action and adventure",
    genres: ["Action", "Adventure"],
  },
  {
    id: "edge",
    label: "Edge of the Seat",
    sub: "Tension and stakes",
    genres: ["Thriller", "Mystery", "Psychological"],
  },
  {
    id: "heartstrings",
    label: "Heartstrings",
    sub: "Love and longing",
    genres: ["Romance", "Drama"],
  },
  {
    id: "laughs",
    label: "Belly Laughs",
    sub: "Comedy first",
    genres: ["Comedy"],
  },
  {
    id: "cozy",
    label: "Cozy Corner",
    sub: "Slow days and warm feelings",
    genres: ["Slice of Life"],
  },
  {
    id: "otherworld",
    label: "Otherworldly",
    sub: "Magic and far-off lands",
    genres: ["Fantasy"],
  },
  {
    id: "mindbend",
    label: "Mind Benders",
    sub: "Big ideas, strange futures",
    genres: ["Sci-Fi", "Psychological"],
  },
  {
    id: "chills",
    label: "After Dark",
    sub: "Horror and the supernatural",
    genres: ["Horror", "Supernatural"],
  },
  {
    id: "underdog",
    label: "Underdogs",
    sub: "Training arcs and big matches",
    genres: ["Sports"],
  },
  {
    id: "isekai",
    label: "Another World",
    sub: "Reborn somewhere new",
    tags: ["Isekai"],
  },
  {
    id: "music",
    label: "On Stage",
    sub: "Bands, idols and performances",
    genres: ["Music"],
  },
  {
    id: "mecha",
    label: "Giant Robots",
    sub: "Pilots and steel",
    genres: ["Mecha"],
  },
];

const SIZE = 12;
const DETAIL_FIELDS = `id title { romaji english native userPreferred } coverImage { extraLarge large color } bannerImage
  format seasonYear genres description(asHtml: false)`;

type Detail = Pick<
  MediaCard,
  "id" | "title" | "bannerImage" | "format" | "seasonYear" | "genres"
> & {
  coverImage: {
    extraLarge: string | null;
    large: string | null;
    color: string | null;
  };
  description: string | null;
};

function shuffle<T>(list: T[]): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Cards for the deck, with TVDB/TMDB art and logos (each looked up at most once a day). */
async function toItems(list: Detail[]): Promise<DiscoverItem[]> {
  return Promise.all(
    list.map(async (m) => {
      const art = await getHeroArt(m.id, !!m.title.english, {
        names: [m.title.english, m.title.romaji].filter(
          (t): t is string => !!t,
        ),
        year: m.seasonYear ?? null,
        movie: m.format === "MOVIE",
      }).catch(() => ({ backdrop: null, logo: null }));
      return {
        id: m.id,
        title: titleOf(m.title),
        banner: art.backdrop ?? m.bannerImage ?? m.coverImage.extraLarge,
        cover: m.coverImage.extraLarge ?? m.coverImage.large,
        logo: art.logo,
        format: m.format,
        year: m.seasonYear ?? null,
        genres: m.genres.slice(0, 3),
        description: plainText(m.description).slice(0, 320),
        color: m.coverImage.color,
      };
    }),
  );
}

/** A random mood's deck: well-liked shows from a random stretch of its most popular. */
export async function moodDeck(
  moodId: string | null,
  exclude: Set<number>,
): Promise<DiscoverDeck> {
  const mood =
    MOODS.find((m) => m.id === moodId) ??
    MOODS[Math.floor(Math.random() * MOODS.length)];
  // genre_in / tag_in need every one listed, so each deal draws on one of the mood's genres.
  const pick = <T>(l?: T[]) =>
    l?.length ? [l[Math.floor(Math.random() * l.length)]] : undefined;
  const vars = { genres: pick(mood.genres), tags: pick(mood.tags) };
  const load = (page: number) =>
    query<{ Page: { media: Detail[] } }>(
      `query ($genres: [String], $tags: [String], $page: Int) { Page(page: $page, perPage: 50) {
      media(type: ANIME, isAdult: false, genre_in: $genres, tag_in: $tags, format_in: [TV, MOVIE, ONA],
            averageScore_greater: 70, sort: POPULARITY_DESC) { ${DETAIL_FIELDS} } } }`,
      { ...vars, page },
      3600,
    );
  // A random stretch of the most popular; the first page when that runs past the end.
  let data = await load(1 + Math.floor(Math.random() * 3));
  if (data.Page.media.length < SIZE) data = await load(1);
  const picks = shuffle(
    data.Page.media.filter((m) => !exclude.has(m.id)),
  ).slice(0, SIZE);
  return {
    label: mood.label,
    sub: mood.sub,
    mood: mood.id,
    items: await toItems(picks),
  };
}

/** "For You": what AniList users recommend for the titles the viewer liked most. */
export async function forYouDeck(
  seeds: { id: number; weight: number }[],
  exclude: Set<number>,
): Promise<DiscoverDeck | null> {
  if (!seeds.length) return null;
  const weight = new Map(seeds.map((s) => [s.id, s.weight]));
  const scores = new Map<number, number>();
  for (const from of await getRecommendations(seeds.map((s) => s.id))) {
    const w = weight.get(from.id) ?? 1;
    for (const { rating, mediaRecommendation: m } of from.recommendations
      .nodes) {
      if (
        !m ||
        m.isAdult ||
        m.type !== "ANIME" ||
        exclude.has(m.id) ||
        rating < 1
      )
        continue;
      // Many seeds agreeing counts for more than one very popular recommendation.
      scores.set(
        m.id,
        (scores.get(m.id) ?? 0) +
          w * Math.log2(1 + rating) * (0.5 + (m.averageScore ?? 60) / 100),
      );
    }
  }
  // The best 30, shuffled, so each visit deals a different hand.
  const ids = shuffle([...scores].sort((a, b) => b[1] - a[1]).slice(0, 30))
    .slice(0, SIZE)
    .map(([id]) => id);
  if (!ids.length) return null;
  const data = await query<{ Page: { media: Detail[] } }>(
    `query ($ids: [Int]) { Page(perPage: 50) { media(id_in: $ids, type: ANIME) { ${DETAIL_FIELDS} } } }`,
    { ids },
    3600,
  );
  const byId = new Map(data.Page.media.map((m) => [m.id, m]));
  const list = ids.map((id) => byId.get(id)).filter((m): m is Detail => !!m);
  return {
    label: "For You",
    sub: "Recommended for you",
    mood: null,
    items: await toItems(list),
  };
}
