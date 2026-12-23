// Who gets which phone notification. Kept apart from the sending (lib/push-news.ts) so it can be tested on its own.

import type { PushMessage } from "./push";
import { isManga, type LibraryState, type SavedAnime } from "./state";

/** An episode or chapter that is out. `id` is the title's id as a library key. */
export type News = { kind: "episode" | "chapter"; id: string; n: number };
export type Follows = { anime: string[]; manga: string[] };

/** What an account is in the middle of: shows it is watching (on its list, or played recently) and manga it is reading. */
export function followsOf(s: Pick<LibraryState, "lists" | "history">): Follows {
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

const cover = (item: SavedAnime) => (item.cover && item.cover.length < 600 ? item.cover : null);

/** The notification for this account, or null if it isn't following the title, has got that far, or has read it on the site. */
export function messageFor(s: Pick<LibraryState, "lists" | "history" | "seen">, e: News): PushMessage | null {
  const follows = followsOf(s);
  if (!(e.kind === "episode" ? follows.anime : follows.manga).includes(e.id)) return null;
  const entry = s.lists[e.id];
  const played = s.history.find((h) => String(h.id) === e.id);
  const at = Math.max(entry?.progress ?? 0, entry?.lastChapter ?? 0, played?.episode ?? 0);
  if (at >= e.n) return null;
  if ((s.seen[newsId(e)] ?? 0) > 0) return null;
  const item = entry ?? played!;
  const episode = e.kind === "episode";
  const out = `${episode ? "Episode" : "Chapter"} ${e.n} is out${episode && e.n > 1 && item.episodes === e.n ? ", and it's the last one" : ""}`;
  // Never the episode's name or picture: the site hides those as spoilers until it's watched.
  // The full stop is for Android, which can put both lines on one.
  const left = !at ? "" : e.n - at > 1 ? `.\nYou left off at ${episode ? "episode" : "chapter"} ${at}.` : ".\nIt's the next one for you.";
  const url = episode ? `/watch/${e.id}?ep=${e.n}` : `/manga/${e.id}`;
  return {
    title: item.title.slice(0, 200),
    body: out + left,
    url,
    tag: newsId(e),
    icon: cover(item),
    buttons: episode ? [{ title: "Watch now", url }, { title: "Details", url: `/anime/${e.id}` }] : [{ title: "Read now", url }],
  };
}

/** The first notification, sent when a device turns them on: names what this account will hear about. `about` is the title pictured. */
export function helloFor(s: Pick<LibraryState, "lists" | "history">): { message: PushMessage; about: News | null } {
  const { anime, manga } = followsOf(s);
  const all = [...anime, ...manga].map((id) => s.lists[id] ?? s.history.find((h) => String(h.id) === id)!);
  const first = [...all].sort((a, b) => b.updatedAt - a.updatedAt)[0];
  const others = all.length - 1;
  const body = first
    ? `You'll hear about ${first.title.slice(0, 80)}${others > 0 ? ` and ${others} more` : ""}.`
    : "New episodes and chapters will show up here.";
  return {
    message: { title: "Notifications are on", body, url: "/", tag: "hello", icon: first ? cover(first) : null },
    about: first ? { kind: isManga(first) ? "chapter" : "episode", id: String(first.id), n: 0 } : null,
  };
}
