// What the site depends on, what counts as down and why, and when the owner is told. Nothing here fetches (lib/status.ts does).

export type Service = {
  name: string;
  /** Asked with a plain GET. Without one, lib/status.ts asks it the way the site does. */
  url?: string;
  headers?: Record<string, string>;
  /** It always refuses this server, which still says it's running. */
  refuses?: boolean;
};

/** In a fixed order: /api/health gives the results without names, and scripts/check-live.mjs matches them up by it. */
export const GROUPS: { title: string; services: Service[] }[] = [
  { title: "Mayoi", services: [{ name: "Titles and lists" }, { name: "Relay" }] },
  {
    title: "Anime servers",
    services: [
      { name: "AnimoTVSlash" },
      { name: "Reanime", url: "https://reanime.sharky.systems/manifest.json" },
      { name: "AniPM", url: "https://ani.pm" },
      { name: "KickAssAnime", url: "https://kaa.lt" },
      { name: "Sun", url: "https://api.strm.cx/v1/availability?anilist_id=21&episode_number=1" },
    ],
  },
  {
    title: "Manga sources",
    services: [
      { name: "MangaDex", url: "https://api.mangadex.org/ping", headers: { "User-Agent": "Mayoi/1.0 (+https://mayoi.co)" } },
      // Asking it through the relay instead would cost money each time.
      { name: "Atsumaru", url: "https://atsu.moe", refuses: true },
      { name: "MangaPill", url: "https://mangapill.com" },
      { name: "MangaBuddy", url: "https://api.mangak.io/titles/search?page=1&limit=1&q=a" },
      { name: "MangaBuddy UK", url: "https://mangabuddy1.co.uk/home" },
      { name: "MangaKatana", url: "https://mangakatana.com" },
      { name: "WeebCentral", url: "https://weebcentral.com" },
      { name: "Asura Scans", url: "https://api.asurascans.com" },
    ],
  },
];

/** The accounts' database, checked after the services above. */
export const DATABASE = "Accounts and libraries";

/** Why an answer means the service can't be used, or null when it can. A status of null is no answer in time. */
export function whyDown(status: number | null, refuses = false): string | null {
  if (status === null) return "No answer";
  if (status === 401) return "Asks for a sign-in or a human check (error 401)";
  if (status === 403) return refuses ? null : "Blocks this site (error 403)";
  if (status === 429) return refuses ? null : "Says we ask too often (error 429)";
  return status >= 500 ? `Its own server is failing (error ${status})` : null;
}

export type Check = { name: string; why: string | null };
export type Problem = { name: string; why: string; from: number; to: number };
export type StatusState = {
  /** What is down now, since when, and whether the owner has been told. */
  down: Record<string, { why: string; since: number; told: boolean }>;
  /** The last ones that came back, newest first. */
  recent: Problem[];
  /** The day (UTC) the owner was last told that the paid proxy is done, and whether they know it is nearly empty. */
  proxyDay: string;
  proxyLow: boolean;
};
export const freshState = (): StatusState => ({ down: {}, recent: [], proxyDay: "", proxyLow: false });

/** The paid proxy, in MB. `total` is what is left of the data that was bought, null until the owner has entered it. */
export type Proxy = { used: number; limit: number; total: number | null };
/** The relay stops buying chapter pages this many MB before the day's limit, so chapter lists still work (KEPT_FOR_LISTS there). */
const KEPT_FOR_LISTS = 5;
const LOW_MB = 100;
export const proxyDone = (p: Proxy) => p.used >= p.limit - KEPT_FOR_LISTS || (p.total !== null && p.total <= 0);

export type Alert = { title: string; body: string; tag: string };

/** 29.98, 4.5, 30: at most two decimals. */
export const mb = (n: number) => String(Math.round(n * 100) / 100);

/** 12 min, 3 h, 2 days */
export function lasted(ms: number): string {
  const min = Math.max(1, Math.round(ms / 60_000));
  return min < 90 ? `${min} min` : min < 48 * 60 ? `${Math.round(min / 60)} h` : `${Math.round(min / 1440)} days`;
}

const count = (names: string[], one: string, many: string) => (names.length === 1 ? `${names[0]} ${one}` : `${names.length} services ${many}`);

/**
 * One round of checks: what to remember, and what to tell the owner. Something has to fail twice in a row, so a blip
 * stays quiet. While nobody is chosen to be told (`heard` false), nothing counts as told: they get it once somebody is.
 */
export function judge(old: StatusState, checks: Check[], proxy: Proxy | null, now: number, heard = true): { state: StatusState; alerts: Alert[] } {
  const state: StatusState = { ...old, down: {}, recent: old.recent };
  const alerts: Alert[] = [];
  const fell: string[] = [];
  const back: string[] = [];
  for (const { name, why } of checks) {
    const had = old.down[name];
    if (why) {
      state.down[name] = { why, since: had?.since ?? now, told: !!had && heard };
      if (had && !had.told) fell.push(name);
    } else if (had) {
      state.recent = [{ name, why: had.why, from: had.since, to: now }, ...state.recent].slice(0, 6);
      if (had.told) back.push(name);
    }
  }
  if (fell.length) alerts.push({ title: count(fell, "is down", "are down"), body: fell.map((n) => (fell.length > 1 ? `${n}: ${state.down[n].why}` : state.down[n].why)).join("\n"), tag: "status-down" });
  if (back.length) alerts.push({ title: count(back, "is back", "are back"), body: back.map((n) => `${back.length > 1 ? `${n}: d` : "D"}own for ${lasted(now - old.down[n].since)}`).join("\n"), tag: "status-back" });

  if (proxy) {
    const day = new Date(now).toISOString().slice(0, 10);
    const total = proxy.total === null ? "" : ` ${mb(Math.max(0, proxy.total))} MB left in total.`;
    if (proxyDone(proxy) && old.proxyDay !== day) {
      state.proxyDay = day;
      const empty = proxy.total !== null && proxy.total <= 0;
      alerts.push({ title: empty ? "The paid proxy is empty" : "The paid proxy is done for today", body: empty ? "New Atsumaru pages won't load until you buy more data." : `New Atsumaru pages wait until 00:00 UTC.${total}`, tag: "status-proxy" });
    }
    const low = proxy.total !== null && proxy.total <= LOW_MB;
    if (low && !old.proxyLow && proxy.total! > 0) alerts.push({ title: "Proxy data is running out", body: total.trim(), tag: "status-proxy-low" });
    // Kept while the total is unknown, so it isn't said twice.
    if (proxy.total !== null) state.proxyLow = low;
  }
  return heard ? { state, alerts } : { state: { ...state, proxyDay: old.proxyDay, proxyLow: old.proxyLow }, alerts: [] };
}
