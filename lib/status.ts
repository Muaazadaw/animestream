// Asking everything the site depends on whether it works, and telling the owner when something doesn't. Server only.

import { askAniList } from "./anilist-endpoint";
import { cached } from "./cache";
import { dbGet, dbSet, withLock } from "./db";
import { allDevices, forgetDevices, sendPush, siteKeys } from "./push";
import { databaseSize, hasRedis } from "./redis";
import { relayJson } from "./relay";
import { DATABASE, freshState, GROUPS, judge, whyDown, type Alert, type Check, type Proxy, type Service, type StatusState } from "./status-rules";

const STATE = "status:state";
/** The account whose devices get the alerts, chosen on /admin. */
const ALERTS = "status:alerts";
/** What was left of the bought proxy data when the owner last entered it, and what has gone through the relay since, in bytes. */
const PACK = "relay:pack";
type Pack = { left: number; used: number; at: number };

const relayUrl = () => (process.env.ANILIST_PROXY_URL ?? "").trim().replace(/\/$/, "");
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";

export type Result = Check & { ms: number };

/** The answer's status, or null when none came in time. */
async function ask(s: Service, timeout: number): Promise<number | null> {
  const get = (url: string, init: RequestInit = {}) =>
    fetch(url, { cache: "no-store", redirect: "follow", signal: AbortSignal.timeout(timeout), ...init }).then(
      (r) => {
        // Only the status matters, and a Worker has six connections: an unread page would hold one.
        r.body?.cancel().catch(() => {});
        return r.status;
      },
      () => null,
    );
  // The way the pages ask, so the backup counts. Two tries have to fit in one: Render's, then Vercel's.
  if (s.name === "Titles and lists")
    return askAniList('{"query":"query { Media(id: 21) { id } }"}', { cache: "no-store", timeoutMs: timeout / 2 }).then(
      ({ res }) => {
        res.body?.cancel().catch(() => {});
        return res.status;
      },
      () => null,
    );
  if (s.name === "Relay") return get(relayUrl());
  if (s.name === "AnimoTVSlash") {
    // Its front page stays up while it refuses every video, so this asks for one, through the relay like the player does.
    const said = await relayJson<{ status: number }>("/hsub", { site: "animo", id: 21, episode: 1, lang: "sub" }, timeout);
    // The player asks it straight when the relay is the one that's refused, so this does too.
    if (said && said.status !== 0 && said.status !== 403 && said.status !== 429 && said.status < 500) return said.status;
    const site = "https://animotvslash.ru";
    return get(`${site}/api/stream/sources/koto?anilistId=21&episode=1&lang=sub`, { headers: { "User-Agent": UA, Referer: `${site}/`, Origin: site } });
  }
  return get(s.url!, { headers: { "User-Agent": UA, ...s.headers } });
}

/** One miss gets a second try, so a single slow moment doesn't show as an outage. */
async function check(s: Service): Promise<Result> {
  let start = Date.now();
  let why = whyDown(await ask(s, 8000), s.refuses);
  if (why) {
    start = Date.now();
    why = whyDown(await ask(s, 6000), s.refuses);
  }
  return { name: s.name, why, ms: Date.now() - start };
}

/** Every service in GROUPS, in order (the relay only where there is one). */
async function checkServices(): Promise<{ title: string; results: Result[] }[]> {
  return Promise.all(GROUPS.map(async (g) => ({ title: g.title, results: await Promise.all(g.services.filter((s) => s.name !== "Relay" || relayUrl()).map(check)) })));
}

export type Database = { why: string | null; used: number; max: number };
/** The database with the accounts and libraries. A full one refuses anything new. Null where there is none (next dev, builds). */
async function checkDatabase(): Promise<Database | null> {
  if (!hasRedis()) return null;
  return databaseSize().then(
    ({ used, max }) => ({ why: max > 0 && used >= max ? "Full: new changes aren't saved" : null, used, max }),
    (e) => ({ why: /limit/i.test(String(e)) ? "Over its limit" : "No answer", used: 0, max: 0 }),
  );
}

type RelayInfo = { upstreamProxy: boolean; paid: { lists: number; pictures: number; limitMb: number; saved: boolean } };

/**
 * The paid proxy: the relay counts today's use and keeps the limit. Null when there is no such proxy, "unknown"
 * when the relay doesn't answer or hasn't got the day's count back yet (it buys nothing until then).
 */
export async function proxyNow(): Promise<Proxy | "unknown" | null> {
  const url = relayUrl();
  if (!url) return null;
  const [info, pack] = await Promise.all([
    fetch(url, { cache: "no-store", signal: AbortSignal.timeout(8000) })
      .then((r) => r.json() as Promise<RelayInfo>)
      .catch(() => null),
    dbGet<Pack>(PACK).catch(() => null),
  ]);
  if (info && !info.upstreamProxy) return null;
  if (!info?.paid?.saved) return "unknown";
  return { used: (info.paid.lists + info.paid.pictures) / 1e6, limit: info.paid.limitMb, total: pack ? (pack.left - pack.used) / 1e6 : null };
}

/** Every check there is, and when it ran. */
async function checkEverything() {
  const [groups, database, proxy] = await Promise.all([checkServices(), checkDatabase(), proxyNow()]);
  return { at: Date.now(), groups, database, proxy };
}
/** The same for people looking: at most a minute old, and run once for everyone who looks in that minute. */
export const statusNow = () => cached("status:checks", { fresh: 60, keep: 60 }, checkEverything);

/** The owner read `mb` off their proxy company's page. */
export const setProxyLeft = (mb: number) => withLock(PACK, () => dbSet(PACK, { left: mb * 1e6, used: 0, at: Date.now() } satisfies Pack));

/** The relay used this many bytes more. */
export const countProxy = (bytes: number) =>
  withLock(PACK, async () => {
    const pack = await dbGet<Pack>(PACK);
    if (pack && bytes) await dbSet(PACK, { ...pack, used: pack.used + bytes });
  });

export const alertsFor = () => dbGet<string>(ALERTS);
export const setAlertsFor = (account: string) => dbSet(ALERTS, account);
export const statusState = async (): Promise<StatusState> => ({ ...freshState(), ...(await dbGet<StatusState>(STATE)) });

/** The 15-minute check: remembers what is down and since when, and sends the owner what is new. */
export async function watchStatus(): Promise<{ down: string[]; sent: number }> {
  const [{ groups, database, proxy }, old, owner] = await Promise.all([checkEverything(), statusState(), alertsFor()]);
  const checks: Check[] = [...groups.flatMap((g) => g.results), ...(database ? [{ name: DATABASE, why: database.why }] : [])];
  const { state, alerts } = judge(old, checks, proxy === "unknown" ? null : proxy, Date.now(), !!owner);
  // Saved before anything is sent: a run that dies half way loses an alert rather than repeating it.
  if (JSON.stringify(state) !== JSON.stringify(old)) await dbSet(STATE, state);
  return { down: Object.keys(state.down), sent: owner && alerts.length ? await tell(owner, alerts) : 0 };
}

/** Sends these to every device of the account that has notifications on. Returns how many arrived. */
export async function tell(owner: string, alerts: Alert[]): Promise<number> {
  const [keys, devices] = await Promise.all([siteKeys(), allDevices()]);
  const mine = Object.entries(devices).filter(([, d]) => d.user === owner);
  const sends = await Promise.all(
    mine.flatMap(([endpoint, d]) => alerts.map(async (a) => ({ endpoint, status: await sendPush({ endpoint, p256dh: d.p256dh, auth: d.auth }, { ...a, url: "/status" }, keys) }))),
  );
  const gone = [...new Set(sends.filter((s) => s.status === 404 || s.status === 410).map((s) => s.endpoint))];
  if (gone.length) await forgetDevices(gone);
  return sends.filter((s) => s.status >= 200 && s.status < 300).length;
}
