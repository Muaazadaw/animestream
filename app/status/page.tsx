import type { Metadata } from "next";
import { proxied } from "@/lib/sources/util";

export const metadata: Metadata = { title: "Status" };
// Checked fresh at most once a minute.
export const revalidate = 60;

/** `proxy`: checked the way Mayoi reaches it, through the site's own HLS route (the site refuses Cloudflare). */
type Service = { name: string; url: string; proxy?: boolean };

const env = (v: string | undefined) => (v ?? "").replace(/\/$/, "");

const GROUPS: { title: string; services: Service[] }[] = [
  {
    title: "Mayoi",
    services: [
      { name: "AniList (anime data)", url: "https://graphql.anilist.co" },
      { name: "Relay (AniList + playlists Render fetches for us)", url: env(process.env.ANILIST_PROXY_URL) },
    ],
  },
  {
    title: "Anime servers",
    services: [
      { name: "AnimoTVSlash", url: "https://animotvslash.ru" },
      { name: "Reanime", url: "https://reanime.sharky.systems/manifest.json" },
      { name: "AniPM", url: "https://ani.pm" },
      { name: "KickAssAnime", url: "https://kaa.lt" },
      { name: "Sun (strm.cx)", url: "https://api.strm.cx/v1/availability?anilist_id=21&episode_number=1" },
      { name: "AniWaves", url: "https://aniwaves.tv", proxy: true },
      { name: "AnimeGG", url: "https://www.animegg.org" },
      { name: "AnimeAV1 (ESP)", url: "https://animeav1.com" },
      { name: "AnimeSaturn (ITA)", url: "https://animesaturn.ro" },
    ],
  },
  {
    title: "Manga sources",
    services: [
      { name: "MangaDex", url: "https://api.mangadex.org/ping" },
      { name: "Atsumaru", url: "https://atsu.moe/api/manga/page?id=eXk1", proxy: true },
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
    const res = await fetch(s.proxy ? await proxied(s.url) : s.url, {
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
