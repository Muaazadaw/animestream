import { isManga } from "./state";
import { getFavorites, getLists, type SavedAnime } from "./storage";

/**
 * What the viewer liked, for recommendations: favourites count most, then high scores, then what
 * they finished or are on now (the 25 strongest). `exclude` is everything they've started,
 * finished or dropped; titles they only plan to see are fair picks.
 */
export function likedSeeds(manga: boolean): {
  seeds: { id: number; weight: number }[];
  exclude: number[];
} {
  const lists = Object.values(getLists());
  const favs = Object.values(getFavorites()).filter((f) => f.on);
  // Recommendations come from AniList, so only titles on it (numeric ids) count.
  const ofType = (a: SavedAnime): a is SavedAnime & { id: number } => typeof a.id === "number" && isManga(a) === manga;

  const weight = new Map<number, number>();
  for (const f of favs) if (ofType(f)) weight.set(f.id, 4);
  for (const e of lists) {
    if (!ofType(e) || e.status === "DROPPED" || e.status === "PLANNING")
      continue;
    const w =
      e.score >= 80
        ? 1 + e.score / 25
        : e.score > 0 && e.score < 60
          ? 0
          : e.status === "COMPLETED" || e.status === "REPEATING"
            ? 1.5
            : 1;
    if (w > 0) weight.set(e.id, Math.max(weight.get(e.id) ?? 0, w));
  }
  const seeds = [...weight]
    .map(([id, w]) => ({ id, weight: w }))
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 25);
  const exclude = lists.filter((e) => e.status !== "PLANNING" && typeof e.id === "number").map((e) => e.id as number);
  return { seeds, exclude };
}
