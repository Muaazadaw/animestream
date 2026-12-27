import type { Metadata } from "next";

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

export default async function StatusPage() {
  const [groups, proxy] = await Promise.all([
    Promise.all(GROUPS.map(async (g) => ({ ...g, results: await Promise.all(g.services.filter((s) => s.url).map(check)) }))),
    proxyToday(),
  ]);
  const all = groups.flatMap((g) => g.results);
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
      {proxy ? (
        <section className="status__group">
          <h2>Paid proxy today</h2>
          <div className="status__row">
            <span className={`status__dot ${proxy !== "unknown" && proxy.left > 0 ? "is-up" : "is-down"}`} />
            <strong>{proxy === "unknown" ? "Data left" : proxy.left > 0 ? `${mb(proxy.left)} MB left` : "Used up for today"}</strong>
            <span className="muted">{proxy === "unknown" ? "No answer" : `${mb(proxy.used)} of ${mb(proxy.limit)} MB used`}</span>
          </div>
          {proxy !== "unknown" ? (
            <div className="status__proxy">
              <div className="status__bar" aria-hidden>
                <span style={{ width: `${(proxy.left / proxy.limit) * 100}%` }} />
              </div>
              <p className="muted">Starts again at 00:00 UTC.</p>
            </div>
          ) : null}
        </section>
      ) : null}
      {/* TMDB's API terms ask for this sentence somewhere on the site: keep it. */}
      <p className="status__legal">This product uses the TMDB API but is not endorsed or certified by TMDB.</p>
    </div>
  );
}
