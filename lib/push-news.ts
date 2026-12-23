// The 15-minute check behind phone notifications: what came out since the last one, and who to tell. Server only.

import { getAnime, getManga } from "./anilist";
import { anilistQuery } from "./anilist-cache";
import { dbGet, dbSet, withLock } from "./db";
import { getShowArt } from "./extras";
import { imageUrl } from "./images";
import { mangaFeed } from "./manga/feed";
import { allDevices, forgetDevices, sendPush, siteKeys, type PushMessage } from "./push";
import { airedSince, claimNews, followsOf, helloFor, messageFor, type Follows, type News } from "./push-rules";
import { episodeIsUp } from "./sources";
import { emptyState, type LibraryState } from "./state";
import { raceTimeout } from "./timeout";

const STATE = "push:state";
type State = {
  /** The highest episode or chapter known to be out, for every title someone follows. */
  known: Record<string, number>;
  /** What each account follows, read from its library every few hours (a library can be hundreds of KB). */
  follows: Record<string, Follows & { at: number }>;
  /** When each show was first followed (ms). */
  since: Record<string, number>;
};
const FOLLOWS_MS = 3 * 3600_000;
/** An episode no server has after this long is given up on. */
const EPISODE_WINDOW_S = 3 * 86400;
const CHAPTER_WINDOW_MS = 2 * 86400_000;
const EPISODE_CHECKS = 12;

async function libraryOf(user: string): Promise<LibraryState> {
  return { ...emptyState(), ...(await dbGet<LibraryState>(`library:${user}`)) };
}

/** The newest aired episode of each followed show, once a server really has it (servers are often hours behind the broadcast). */
async function episodesOut(ids: string[], since: Record<string, number>, known: Record<string, number>): Promise<News[]> {
  if (!ids.length) return [];
  const now = Math.floor(Date.now() / 1000);
  type Aired = { mediaId: number; episode: number; airingAt: number };
  // With a fixed key this gets the last check's answer while a new one loads, so it asks half an hour ahead.
  const data = await anilistQuery<{ Page: { airingSchedules: Aired[] } }>(
    {
      query: `query ($ids: [Int], $from: Int, $to: Int) {
        Page(perPage: 50) {
          airingSchedules(mediaId_in: $ids, airingAt_greater: $from, airingAt_lesser: $to, sort: TIME_DESC) { mediaId episode airingAt }
        }
      }`,
      variables: { ids: ids.map(Number), from: now - EPISODE_WINDOW_S, to: now + 1800 },
    },
    { ttl: 60, key: "push:aired" },
  );
  const newest = airedSince(data.Page.airingSchedules, since, known, now * 1000);
  // shortcut: the newest 12 shows per check, raise it when accounts follow more shows than air in a few hours.
  const checked = await Promise.all(
    newest.slice(0, EPISODE_CHECKS).map(async ([id, n]) => ((await episodeIsUp(Number(id), n).catch(() => false)) ? [{ kind: "episode" as const, id, n }] : [])),
  );
  return checked.flat();
}

/** The chapters in Latest Updates (every source, rebuilt every 15 minutes) of the manga being read. */
async function chaptersOut(ids: string[]): Promise<News[]> {
  if (!ids.length) return [];
  const wanted = new Set(ids);
  return (await mangaFeed()).fresh.flatMap((c) => {
    const id = c.href.replace("/manga/", "");
    const n = Math.floor(Number(c.left?.match(/^Ch\. (\d+(?:\.\d+)?)$/)?.[1]));
    return n > 0 && wanted.has(id) && Date.now() - Date.parse(c.at ?? "") < CHAPTER_WINDOW_MS ? [{ kind: "chapter" as const, id, n }] : [];
  });
}

type Art = Pick<PushMessage, "image" | "logo">;

/** The title's own wide artwork and logo: never the episode's picture, which can be a spoiler. Empty when it can't be had in time. */
async function artFor(e: News | null, ms: number): Promise<Art> {
  if (!e || !/^\d+$/.test(e.id)) return {};
  const look = async (): Promise<Art> => {
    const m = await (e.kind === "episode" ? getAnime : getManga)(Number(e.id));
    const show = m && e.kind === "episode" ? await getShowArt(m).catch(() => null) : null;
    // The full-size file is several MB; a phone's notification is about 1200 pixels wide.
    const image = imageUrl((show?.backdrop ?? m?.bannerImage)?.replace("/t/p/original/", "/t/p/w1280/"));
    const logo = imageUrl(show?.logo);
    // A message may be 4 KB in all.
    return { image: image && image.length < 600 ? image : null, logo: logo && logo.length < 600 ? logo : null };
  };
  return (await raceTimeout(look(), ms, "notification art")) ?? {};
}

/** The first notification a device gets, with the artwork of the title this account was last busy with. */
export async function helloMessage(user: string): Promise<PushMessage> {
  const { message, about } = helloFor(await libraryOf(user));
  return { ...message, ...(await artFor(about, 2500)) };
}

/** Finds what's new and sends it. Returns counts for the log. */
export async function sendNews(): Promise<{ devices: number; news: number; sent: number; failed: number }> {
  const devices = Object.entries(await allDevices());
  const users = [...new Set(devices.map(([, d]) => d.user))];
  const state = (await dbGet<State>(STATE)) ?? { known: {}, follows: {}, since: {} };
  const none = { devices: devices.length, news: 0, sent: 0, failed: 0 };
  if (!users.length && !Object.keys(state.follows).length) return none;

  const before = new Set(Object.values(state.follows).flatMap((f) => [...f.anime, ...f.manga]));
  const follows: State["follows"] = {};
  await Promise.all(
    users.map(async (u) => {
      const had = state.follows[u];
      follows[u] = had && Date.now() - had.at < FOLLOWS_MS ? had : { at: Date.now(), ...followsOf(await libraryOf(u)) };
    }),
  );
  const all = (kind: keyof Follows) => [...new Set(Object.values(follows).flatMap((f) => f[kind]))];
  const [anime, manga] = [all("anime"), all("manga")];
  const since = Object.fromEntries(anime.map((id) => [id, state.since[id] ?? Date.now()]));
  const quiet = (what: string) => (e: unknown) => (console.warn(`[push] ${what} check failed: ${String(e).slice(0, 120)}`), [] as News[]);
  const found = (await Promise.all([episodesOut(anime, since, state.known).catch(quiet("episode")), chaptersOut(manga).catch(quiet("chapter"))])).flat();

  // Noted as known before anything is sent: a check that dies half way loses a notification rather than repeating it.
  const news = await withLock(STATE, async () => {
    const now = (await dbGet<State>(STATE)) ?? state;
    const followed = new Set([...anime, ...manga]);
    const known = Object.fromEntries(Object.entries(now.known).filter(([id]) => followed.has(id)));
    const fresh = claimNews(known, before, found);
    const next = { known, follows, since } satisfies State;
    if (JSON.stringify(next) !== JSON.stringify(now)) await dbSet(STATE, next);
    return fresh;
  });
  if (!news.length) return none;

  const [keys, arts] = await Promise.all([siteKeys(), Promise.all(news.map((e) => artFor(e, 6000)))]);
  const results = await Promise.all(
    users.map(async (u) => {
      const theirs = news.filter((e) => follows[u][e.kind === "episode" ? "anime" : "manga"].includes(e.id));
      if (!theirs.length) return [];
      const library = await libraryOf(u);
      const messages = theirs.flatMap((e) => {
        const m = messageFor(library, e);
        return m ? [{ ...m, ...arts[news.indexOf(e)] }] : [];
      });
      return Promise.all(
        devices
          .filter(([, d]) => d.user === u)
          .flatMap(([endpoint, d]) => messages.map(async (m) => ({ endpoint, status: await sendPush({ endpoint, p256dh: d.p256dh, auth: d.auth }, m, keys) }))),
      );
    }),
  );
  const sends = results.flat();
  // 404 and 410 mean the device turned notifications off or removed the app.
  const gone = [...new Set(sends.filter((s) => s.status === 404 || s.status === 410).map((s) => s.endpoint))];
  if (gone.length) await forgetDevices(gone);
  const sent = sends.filter((s) => s.status >= 200 && s.status < 300).length;
  return { devices: devices.length, news: news.length, sent, failed: sends.length - sent };
}
