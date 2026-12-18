// How titles from outside AniList sit among AniList's in a search: the rated ones take their place by score
// (or alongside, rank for rank, in any other sort); the unrated ones come after everything (see /api/search/more).

import type { MediaCard } from "./anilist";
import type { ExternalHit } from "./manga/external";

export type SearchItem = { a: MediaCard; x?: undefined } | { x: ExternalHit; a?: undefined };

export function mergeRanked(media: MediaCard[], hits: ExternalHit[], sort: string): SearchItem[] {
  const items: SearchItem[] = [...media.map((a) => ({ a })), ...hits.map((x) => ({ x }))];
  if (!media.length || !hits.length) return items;
  if (sort === "SCORE_DESC") {
    const score = (i: SearchItem) => (i.a ? i.a.averageScore : i.x.score) ?? -1;
    return items.sort((p, q) => score(q) - score(p));
  }
  // The same sort in both lists: a title's place in its own list says where it belongs in the merged one.
  const at = new Map<SearchItem, number>();
  media.forEach((_, i) => at.set(items[i], (i + 0.5) / media.length));
  hits.forEach((_, i) => at.set(items[media.length + i], (i + 0.5) / hits.length));
  return items.sort((p, q) => at.get(p)! - at.get(q)!);
}
