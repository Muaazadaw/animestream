// The boxes of the manga search's genre picker, and what each one is to the two databases behind it: a genre or
// one or more tags to AniList, a genre or a tag to MangaBaka. Pure, so tests/ can run it.

/** Picking this genre in a manga search lists the adult (18+) titles, which stay hidden otherwise. */
export const ADULT_GENRE = "Adult";

export const MANGA_GENRES = [
  "Action", ADULT_GENRE, "Adventure", "Boys Love", "Comedy", "Crime", "Drama", "Ecchi", "Fantasy", "Girls Love", "Harem", "Historical",
  "Horror", "Isekai", "Mahou Shoujo", "Mecha", "Medical", "Music", "Mystery", "Philosophical", "Psychological", "Romance", "Sci-Fi",
  "Slice of Life", "Sports", "Superhero", "Supernatural", "Thriller", "Tragedy", "Wuxia",
];
export const MANGA_THEMES = [
  "Aliens", "Animals", "Cooking", "Crossdressing", "Cultivation", "Delinquents", "Demons", "Dungeons", "Gender Bender", "Ghosts", "Gyaru",
  "Mafia", "Magic", "Martial Arts", "Military", "Monster Girls", "Ninja", "Office Workers", "Police", "Post-Apocalyptic", "Reincarnation",
  "Revenge", "Samurai", "School Life", "Survival", "Time Travel", "Vampires", "Video Games", "Villainess", "Virtual Reality", "Zombies",
];

/** The boxes that are tags on AniList, by its names for them. The others are its genres. */
const TAGS: Record<string, string[]> = {
  "Boys Love": ["Boys' Love"], Crime: ["Crime"], "Girls Love": ["Yuri"], Harem: ["Female Harem", "Male Harem", "Mixed Gender Harem"], Historical: ["Historical"],
  Isekai: ["Isekai"], Medical: ["Medicine"], Philosophical: ["Philosophy"], Superhero: ["Superhero"], Tragedy: ["Tragedy"], Wuxia: ["Wuxia"],
  ...Object.fromEntries(MANGA_THEMES.map((t) => [t, [t]])),
  Cooking: ["Food"], Dungeons: ["Dungeon"], "Gender Bender": ["Gender Bending"], Ghosts: ["Ghost"], "Monster Girls": ["Monster Girl"],
  "Office Workers": ["Office"], "School Life": ["School"], "Time Travel": ["Time Manipulation"], Vampires: ["Vampire"],
  "Virtual Reality": ["Virtual World"], Zombies: ["Zombie"],
};

/** The female, the male and the mixed harem are one here. */
export const oneHarem = (tag: string) => (/ harem$/i.test(tag) ? "Harem" : tag);

/** Tags about sexual violence and the like, which the databases call safe: not shown on a title's page. */
export const crudeTag = (tag: string) => /\b(rap(e|ed|ist|ists)|sexual|molest\w*|incest\w*|pa?edo\w*|loli\w*|shota\w*|sex|slaves?|prostitut\w*)\b/i.test(tag);

/** "Match any" asks AniList once per pick, and each one counts towards its 30 a minute: this many picks at most. */
export const OR_LIMIT = 6;

type One = { genre?: string; tag?: string };
type Terms = { genres?: string[]; tags?: string[] };
const terms = (ones: One[]): Terms => {
  const genres = ones.flatMap((o) => o.genre ?? []);
  const tags = ones.flatMap((o) => o.tag ?? []);
  return { genres: genres.length ? genres : undefined, tags: tags.length ? tags : undefined };
};

/**
 * What to ask AniList for a pick of genres (and, for anime, tags). It only knows "all of these", so everything that means
 * "one of these" (match "or", and Harem, which is three tags there) becomes several questions: `any`. `not` goes with each.
 */
export function genreQuestions(p: { genres?: string[]; tags?: string[]; exclude?: string[]; match?: string }): { any: Terms[]; not: Terms } {
  const genre = (name: string): One[] => TAGS[name]?.map((tag) => ({ tag })) ?? [{ genre: name }];
  const tag = (name: string): One[] => (name === "Harem" ? genre(name) : [{ tag: name }]);
  // Each name once: a repeated one in a link would multiply the questions.
  const picks = [...[...new Set(p.genres)].filter((g) => g !== ADULT_GENRE).map(genre), ...[...new Set(p.tags)].map(tag)];
  const all = picks.reduce<One[][]>((sets, ones) => sets.flatMap((set) => ones.map((o) => [...set, o])), [[]]);
  const any = p.match === "or" && picks.length ? picks.slice(0, OR_LIMIT).flat().map((o) => [o]) : all;
  return { any: any.map(terms), not: terms((p.exclude ?? []).flatMap(genre)) };
}

/** MangaBaka's genres, by its own names. It refuses a search with any other, so the rest are asked for as tags. */
const BAKA_GENRES = new Set([
  "action", "adventure", "boys_love", "comedy", "drama", "ecchi", "fantasy", "gender_bender", "girls_love", "harem", "historical", "horror",
  "mahou_shoujo", "martial_arts", "mecha", "music", "mystery", "psychological", "romance", "school_life", "sci-fi", "slice_of_life", "sports",
  "supernatural", "thriller", "tragedy",
]);

/** A pick in MangaBaka's words. */
export function bakaTerms(names: string[] = []): { genres: string[]; tags: string[] } {
  const slug = (name: string) => name.toLowerCase().replace(/ /g, "_");
  const known = names.filter((n) => n !== ADULT_GENRE);
  return {
    genres: known.map(slug).filter((s) => BAKA_GENRES.has(s)),
    tags: known.filter((n) => !BAKA_GENRES.has(slug(n))).map((n) => (n === "Philosophical" ? "Philosophy" : n)),
  };
}
