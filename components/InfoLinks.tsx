import type { SiteIds } from "@/lib/extras";
import type { Site } from "@/lib/manga/catalogs";

// Links to the same anime / manga on database sites. A site only shows up when its id for this title is
// known, so every link lands on the right page. The main ones are icons under the synopsis (AniList and
// MyAnimeList); every other site is a text chip under "External links" (MoreLinks). A site is never in both.

/** The sites shown as icons up top. */
const MAIN = new Set(["anilist.co", "myanimelist.net"]);

function sites(kind: "anime" | "manga", id: number | null, ids: SiteIds, title: string): Site[] {
  const q = encodeURIComponent(title);
  if (kind === "anime") {
    // Every site, in this order. One whose id isn't known links to its own search for the title instead of going missing.
    const list: Site[] = [
      id ? { name: "AniList", domain: "anilist.co", href: `https://anilist.co/anime/${id}` } : null,
      {
        name: "MyAnimeList",
        domain: "myanimelist.net",
        href: ids.mal ? `https://myanimelist.net/anime/${ids.mal}` : `https://myanimelist.net/anime.php?q=${q}&cat=anime`,
      },
      { name: "AniDB", domain: "anidb.net", href: ids.anidb ? `https://anidb.net/anime/${ids.anidb}` : `https://anidb.net/search/anime/?adb.search=${q}` },
      { name: "Kitsu", domain: "kitsu.app", href: ids.kitsu ? `https://kitsu.app/anime/${ids.kitsu}` : `https://kitsu.app/anime?text=${q}` },
      {
        name: "Anime-Planet",
        domain: "anime-planet.com",
        href: ids.animeplanet ? `https://www.anime-planet.com/anime/${ids.animeplanet}` : `https://www.anime-planet.com/anime/all?name=${q}`,
      },
      { name: "TheTVDB", domain: "thetvdb.com", href: ids.tvdb ? `https://thetvdb.com/dereferrer/series/${ids.tvdb}` : `https://thetvdb.com/search?query=${q}` },
      {
        name: "TMDB",
        domain: "themoviedb.org",
        href: ids.tmdb ? `https://www.themoviedb.org/${ids.tmdbMovie ? "movie" : "tv"}/${ids.tmdb}` : `https://www.themoviedb.org/search?query=${q}`,
      },
      { name: "IMDB", domain: "imdb.com", href: ids.imdb ? `https://www.imdb.com/title/${ids.imdb}/` : `https://www.imdb.com/find/?q=${q}` },
      {
        name: "aniSearch",
        domain: "anisearch.com",
        href: ids.anisearch ? `https://www.anisearch.com/anime/${ids.anisearch}` : `https://www.anisearch.com/anime/index?text=${q}`,
      },
      {
        name: "LiveChart",
        domain: "livechart.me",
        href: ids.livechart ? `https://www.livechart.me/anime/${ids.livechart}` : `https://www.livechart.me/search?q=${q}`,
      },
    ].filter((x): x is Site => !!x);
    return list;
  }
  const list: (Site | null)[] = [
    id ? { name: "AniList", domain: "anilist.co", href: `https://anilist.co/manga/${id}` } : null,
    ids.mal ? { name: "MyAnimeList", domain: "myanimelist.net", href: `https://myanimelist.net/manga/${ids.mal}` } : null,
    { name: "MangaBuddy", domain: "mangak.io", href: `https://mangak.io/search?q=${q}` },
    ids.kitsu ? { name: "Kitsu", domain: "kitsu.app", href: `https://kitsu.app/manga/${ids.kitsu}` } : null,
  ];
  return list.filter((s): s is Site => !!s);
}

type Props = {
  kind: "anime" | "manga";
  /** The AniList id (null for a title that isn't on AniList). */
  id: number | null;
  title: string;
  ids: SiteIds;
  /** Other databases (MangaUpdates, MangaBaka, MangaDex…), after the rest; a site already listed isn't repeated. */
  more?: Site[];
};

function allSites({ kind, id, title, ids, more = [] }: Props): Site[] {
  const list = sites(kind, id, ids, title);
  for (const s of more) if (!list.some((x) => x.domain === s.domain)) list.push(s);
  return list;
}

/** The main sites as icons. */
export default function InfoLinks(props: Props) {
  const list = allSites(props).filter((s) => MAIN.has(s.domain));
  if (!list.length) return null;
  return (
    <div className="infolinks">
      {list.map((s) => (
        <a key={s.name} href={s.href} target="_blank" rel="noreferrer" title={s.name} aria-label={`${props.title} on ${s.name}`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`https://www.google.com/s2/favicons?domain=${s.domain}&sz=64`} alt="" width={20} height={20} loading="lazy" />
        </a>
      ))}
    </div>
  );
}

/** The sites as text chips under "External links" (all of them with `all`, else the ones the icons don't show); nothing when none are known. */
export function MoreLinks(props: Props & { all?: boolean; icons?: boolean }) {
  const list = allSites(props).filter((s) => props.all || !MAIN.has(s.domain));
  if (!list.length) return null;
  return (
    <>
      <h3 className="detail__h">External links</h3>
      {props.icons ? <InfoLinks {...props} /> : null}
      <div className="hero__genres">
        {list.map((s) => (
          <a key={s.name} className="chip chip--site" href={s.href} target="_blank" rel="noreferrer" aria-label={`${props.title} on ${s.name}`}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`https://www.google.com/s2/favicons?domain=${s.domain}&sz=32`} alt="" width={14} height={14} loading="lazy" />
            {s.name}
          </a>
        ))}
      </div>
    </>
  );
}
