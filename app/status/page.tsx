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
      { name: "AniList (anime data)", url: "https://graphql.anilist.co" },
      { name: "AniFlow API (streams and proxy)", url: env(process.env.ANIFLOW_BASE_URL) },
      { name: "AniVexa", url: env(process.env.ANIVEXA_BASE_URL) },
    ],
  },
  {
    title: "Anime servers",
    services: [
      { name: "AnimoTVSlash", url: "https://animotvslash.ru" },
      { name: "KickAssAnime", url: "https://kaa.lt" },
      { name: "Reanime", url: "https://reanime.sharky.systems/manifest.json" },
      { name: "AniPM", url: "https://ani.pm" },
    ],
  },
  {
    title: "Manga sources",
    services: [
      { name: "MangaDex", url: "https://api.mangadex.org/ping" },
      { name: "Atsumaru", url: "https://atsu.moe" },
      { name: "MangaFire", url: "https://mangafire.to" },
      { name: "MangaBall", url: "https://mangaball.com" },
      { name: "MangaPill", url: "https://mangapill.com" },
      { name: "MangaKatana", url: "https://mangakatana.com" },
      { name: "Asura Scans", url: "https://api.asurascans.com" },
    ],
  },
];

type Result = Service & { up: boolean; ms: number | null; code: number | null };

/** Up means the server answered at all, quickly enough (a 403 from a bot check still means it's running). */
async function check(s: Service): Promise<Result> {
  if (!s.url) return { ...s, up: false, ms: null, code: null };
  const start = Date.now();
  const res = await fetch(s.url, {
    method: "GET",
    cache: "no-store",
    redirect: "follow",
    signal: AbortSignal.timeout(8000),
    headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36" },
  }).catch(() => null);
  return { ...s, up: !!res && res.status < 500, ms: res ? Date.now() - start : null, code: res?.status ?? null };
}

export default async function StatusPage() {
  const groups = await Promise.all(GROUPS.map(async (g) => ({ ...g, results: await Promise.all(g.services.filter((s) => s.url).map(check)) })));
  const all = groups.flatMap((g) => g.results);
  const down = all.filter((r) => !r.up).length;
  const checked = new Date().toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });

  return (
    <div className="container page status">
      <div className={`status__summary ${down ? "is-down" : ""}`}>
        <span className="status__icon">{down ? "!" : "✓"}</span>
        <div>
          <h1>{down ? `${down} of ${all.length} services ${down === 1 ? "isn't" : "aren't"} answering` : "All services are online"}</h1>
          <p className="muted">Checked {checked} UTC · rechecked every minute</p>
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
    </div>
  );
}
