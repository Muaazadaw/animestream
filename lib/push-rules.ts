// Who gets which phone notification. Kept apart from the sending (lib/push-news.ts) so it can be tested on its own.

import type { PushMessage } from "./push";
import { isManga, type LibraryState } from "./state";

/** An episode or chapter that is out. `id` is the title's id as a library key. */
export type News = { kind: "episode" | "chapter"; id: string; n: number };
export type Follows = { anime: string[]; manga: string[] };

/** What an account is in the middle of: shows it is watching (on its list, or played recently) and manga it is reading. */
export function followsOf(s: LibraryState): Follows {
  const active = (id: string) => s.lists[id]?.status === "CURRENT" || s.lists[id]?.status === "REPEATING";
  const listed = Object.keys(s.lists).filter(active);
  const played = s.history
    .filter((h) => !isManga(h))
    .slice(0, 30)
    .map((h) => String(h.id))
    .filter((id) => !s.lists[id] || active(id) || s.lists[id].status === "PLANNING");
  return {
    // Only titles on AniList (numeric ids) have airing dates.
    anime: [...new Set([...listed.filter((id) => !isManga(s.lists[id])), ...played])].filter((id) => /^\d+$/.test(id)),
    manga: listed.filter((id) => isManga(s.lists[id])),
  };
}

/**
 * The newest episode of each show that isn't known yet, latest broadcast first. Only what aired after the show was
 * first followed (`since`, ms) counts: the answer these rows come from can be one check old, so a show just added
 * may only turn up in it later, with episodes that were out all along.
 */
export function airedSince(rows: { mediaId: number; episode: number; airingAt: number }[], since: Record<string, number>, known: Record<string, number>, now: number): [string, number][] {
  const newest = new Map<string, number>();
  for (const { mediaId, episode, airingAt } of rows) {
    const id = String(mediaId);
    if (airingAt * 1000 > now || airingAt * 1000 <= (since[id] ?? now)) continue;
    if (episode > Math.max(known[id] ?? 0, newest.get(id) ?? 0)) newest.set(id, episode);
  }
  return [...newest];
}

/**
 * The news in `found`: numbers above the highest one known for that title, one per title. `known` is brought up to date.
 * A title nobody followed at the last check (`before`) is only noted, so turning notifications on, or adding a show,
 * never sends what was already out.
 */
export function claimNews(known: Record<string, number>, before: Set<string>, found: News[]): News[] {
  const news = new Map<string, News>();
  for (const e of found) {
    if (e.n <= (known[e.id] ?? 0)) continue;
    known[e.id] = e.n;
    if (before.has(e.id)) news.set(e.id, e);
  }
  return [...news.values()];
}

/** The same ids the notifications inside the site use, so one already read there isn't sent. */
const newsId = (e: News) => `${e.kind === "episode" ? "ep" : "ch"}:${e.id}:${e.n}`;

/** The notification for this account, or null if it isn't following the title, has got that far, or has read it on the site. */
export function messageFor(s: LibraryState, e: News): PushMessage | null {
  const follows = followsOf(s);
  if (!(e.kind === "episode" ? follows.anime : follows.manga).includes(e.id)) return null;
  const entry = s.lists[e.id];
  const played = s.history.find((h) => String(h.id) === e.id);
  if (Math.max(entry?.progress ?? 0, entry?.lastChapter ?? 0, played?.episode ?? 0) >= e.n) return null;
  if ((s.seen[newsId(e)] ?? 0) > 0) return null;
  const item = entry ?? played!;
  return {
    title: item.title.slice(0, 200),
    body: e.kind === "episode" ? `Episode ${e.n} is out` : `Chapter ${e.n} is out`,
    url: e.kind === "episode" ? `/watch/${e.id}?ep=${e.n}` : `/manga/${e.id}`,
    tag: newsId(e),
    icon: item.cover && item.cover.length < 600 ? item.cover : null,
  };
}
