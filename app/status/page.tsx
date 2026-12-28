import type { Metadata } from "next";
import { bucketBytes, cached } from "@/lib/cache";
import { databaseSize, hasRedis } from "@/lib/redis";

export const metadata: Metadata = { title: "Status" };
// Checked fresh at most once a minute.
export const revalidate = 60;

type Service = { name: string; url: string };

const env = (v: string | undefined) => (v ?? "").replace(/\/$/, "");

const GROUPS: { title: string; services: Service[] }[] = [
  {
    title: "Mayoi",
    services: [
      { name: "Titles and lists", url: "https://graphql.anilist.co" },
      { name: "Relay", url: env(process.env.ANILIST_PROXY_URL) },
    ],
  },
  {
    title: "Anime servers",
    services: [
      { name: "AnimoTVSlash", url: "https://animotvslash.ru" },
      { name: "Reanime", url: "https://reanime.sharky.systems/manifest.json" },
      { name: "AniPM", url: "https://ani.pm" },
      { name: "KickAssAnime", url: "https://kaa.lt" },
      { name: "Sun", url: "https://api.strm.cx/v1/availability?anilist_id=21&episode_number=1" },
    ],
  },
  {
    title: "Manga sources",
    services: [
      { name: "MangaDex", url: "https://api.mangadex.org/ping" },
      // It refuses this server (403), which still says it's running. Asking it through the relay would cost money each time.
      { name: "Atsumaru", url: "https://atsu.moe" },
      { name: "MangaPill", url: "https://mangapill.com" },
      { name: "MangaBuddy", url: "https://api.mangak.io/titles/search?page=1&limit=1&q=a" },
      { name: "MangaBuddy UK", url: "https://mangabuddy1.co.uk/home" },
      { name: "MangaKatana", url: "https://mangakatana.com" },
      { name: "WeebCentral", url: "https://weebcentral.com" },
      { name: "Asura Scans", url: "https://api.asurascans.com" },
    ],
  },
];

type Result = Service & { up: boolean; ms: number | null; code: number | null };

/**
 * Up means the server answered at all, quickly enough (a 403 from a bot check still means it's
 * running). One miss gets a second try, so a single slow moment doesn't show as an outage.
 */
async function check(s: Service): Promise<Result> {
  if (!s.url) return { ...s, up: false, ms: null, code: null };
  const once = async (timeout: number) => {
    const start = Date.now();
    const res = await fetch(s.url, {
      method: "GET",
      cache: "no-store",
      redirect: "follow",
      signal: AbortSignal.timeout(timeout),
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36" },
    }).catch(() => null);
    return { ...s, up: !!res && res.status < 500, ms: res ? Date.now() - start : null, code: res?.status ?? null };
  };
  const first = await once(8000);
  return first.up ? first : once(6000);
}

/** The database with the accounts and libraries. A full one refuses anything new. Null where there is none (next dev, builds). */
async function accounts(): Promise<{ up: boolean; says: string; left?: number } | null> {
  if (!hasRedis()) return null;
  return databaseSize().then(
    ({ used, max }) => (used >= 0 && max > 0 ? { up: used < max, says: `${mb(used / 1e6)} of ${mb(max / 1e6)} MB used`, left: Math.max(0, max - used) / max } : { up: true, says: "Online" }),
    (e) => ({ up: false, says: /limit/i.test(String(e)) ? "Over its limit" : "Not answering" }),
  );
}

/** Cloudflare's free storage, in GB. More than this still works, it just costs a little. */
const FREE_GB = 10;

/** GB of pictures and saved answers in the bucket, counted at most once an hour. Null without a bucket. */
async function storedGb() {
  const bytes = await cached("status:bucket-bytes", { fresh: 3600, keep: 86400, persist: (b) => b !== null }, bucketBytes).catch(() => null);
  return bytes === null ? null : bytes / 1e9;
}

type RelayInfo = { upstreamProxy: boolean; paid: { lists: number; pictures: number; limitMb: number; saved: boolean } };

/**
 * The paid proxy today, in MB: the relay counts it and keeps the limit. Null when there is no such proxy, "unknown"
 * when the relay doesn't answer or hasn't got the day's count back yet (it buys nothing until then).
 */
async function proxyToday() {
  const url = env(process.env.ANILIST_PROXY_URL);
  if (!url) return null;
  const info = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(8000) })
    .then((r) => r.json() as Promise<RelayInfo>)
    .catch(() => null);
  if (info && !info.upstreamProxy) return null;
  if (!info?.paid?.saved) return "unknown" as const;
  const used = (info.paid.lists + info.paid.pictures) / 1e6;
  return { used, limit: info.paid.limitMb, left: Math.max(0, info.paid.limitMb - used) };
}

/** 29.98, 4.5, 30: at most two decimals. */
const mb = (n: number) => String(Math.round(n * 100) / 100);

/** The bar under a limit: how much of it is left. */
function Left({ part, note }: { part: number; note: string }) {
  return (
    <div className="status__proxy">
      <div className="status__bar" aria-hidden>
        <span style={{ width: `${part * 100}%` }} />
      </div>
      <p className="muted">{note}</p>
    </div>
  );
}

export default async function StatusPage() {
  const [groups, proxy, people, gb] = await Promise.all([
    Promise.all(GROUPS.map(async (g) => ({ ...g, results: await Promise.all(g.services.filter((s) => s.url).map(check)) }))),
    proxyToday(),
    accounts(),
    storedGb(),
  ]);
  const all = [...groups.flatMap((g) => g.results), ...(people ? [people] : [])];
  const down = all.filter((r) => !r.up).length;
  const checked = new Date().toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });

  return (
    <div className="container page status">
      <div className={`status__summary ${down ? "is-down" : ""}`}>
        <span className="status__icon" aria-hidden />
        <div>
          <h1>{down ? `${down} of ${all.length} services ${down === 1 ? "isn't" : "aren't"} answering` : "All services are online"}</h1>
          <p className="muted">Checked {checked} UTC · updates every minute</p>
        </div>
      </div>

      {groups.map((g) => (
        <section key={g.title} className="status__group">
          <h2>{g.title}</h2>
          {g.results.map((r) => (
            <div key={r.name} className="status__row">
              <span className={`status__dot ${r.up ? "is-up" : "is-down"}`} />
              <strong>{r.name}</strong>
              <span className="muted">{r.up ? `${r.ms} ms` : r.code ? `Error ${r.code}` : "No answer"}</span>
            </div>
          ))}
        </section>
      ))}
      {people || gb !== null ? (
        <section className="status__group">
          <h2>Storage</h2>
          {people ? (
            <>
              <div className="status__row">
                <span className={`status__dot ${people.up ? "is-up" : "is-down"}`} />
                <strong>Accounts and libraries</strong>
                <span className="muted">{people.says}</span>
              </div>
              {people.left !== undefined ? <Left part={people.left} note={people.up ? "Lists, history and sign-ins." : "Full: new changes aren't saved."} /> : null}
            </>
          ) : null}
          {gb !== null ? (
            <>
              <div className="status__row">
                <span className={`status__dot ${gb < FREE_GB ? "is-up" : "is-down"}`} />
                <strong>Pictures and saved pages</strong>
                <span className="muted">
                  {mb(gb)} of {FREE_GB} GB used
                </span>
              </div>
              <Left part={Math.max(0, 1 - gb / FREE_GB)} note={`${mb(Math.max(0, FREE_GB - gb))} GB left. Counted once an hour.`} />
            </>
          ) : null}
        </section>
      ) : null}
      {proxy ? (
        <section className="status__group">
          <h2>Paid proxy today</h2>
          <div className="status__row">
            <span className={`status__dot ${proxy !== "unknown" && proxy.left > 0 ? "is-up" : "is-down"}`} />
            <strong>{proxy === "unknown" ? "Data left" : proxy.left > 0 ? `${mb(proxy.left)} MB left` : "Used up for today"}</strong>
            <span className="muted">{proxy === "unknown" ? "No answer" : `${mb(proxy.used)} of ${mb(proxy.limit)} MB used`}</span>
          </div>
          {proxy !== "unknown" ? <Left part={proxy.left / proxy.limit} note="Starts again at 00:00 UTC." /> : null}
        </section>
      ) : null}
      {/* TMDB's API terms ask for this sentence somewhere on the site: keep it. */}
      <p className="status__legal">This product uses the TMDB API but is not endorsed or certified by TMDB.</p>
    </div>
  );
}
