import type { SiteIds } from "@/lib/extras";
import type { Site } from "@/lib/manga/catalogs";

// Links to the same anime / manga on database sites. A site only shows up when its id for this title is
// known, so every link lands on the right page. The main ones are icons under the synopsis (AniList and
// MyAnimeList; for manga also MangaBaka and MangaBuddy); every other site is a text chip under "External
// links" (MoreLinks). A site is never in both.

/** The sites shown as icons up top. */
const MAIN = new Set(["anilist.co", "myanimelist.net", "mangabaka.org", "mangak.io"]);

function sites(kind: "anime" | "manga", id: number | null, ids: SiteIds, title: string): Site[] {
  const list: (Site | null)[] = [
    id ? { name: "AniList", domain: "anilist.co", href: `https://anilist.co/${kind}/${id}` } : null,
    ids.mal ? { name: "MyAnimeList", domain: "myanimelist.net", href: `https://myanimelist.net/${kind}/${ids.mal}` } : null,
    kind === "manga" ? { name: "MangaBuddy", domain: "mangak.io", href: `https://mangak.io/search?q=${encodeURIComponent(title)}` } : null,
    ids.anidb ? { name: "AniDB", domain: "anidb.net", href: `https://anidb.net/anime/${ids.anidb}` } : null,
    ids.kitsu ? { name: "Kitsu", domain: "kitsu.app", href: `https://kitsu.app/${kind}/${ids.kitsu}` } : null,
    ids.animeplanet
      ? { name: "Anime-Planet", domain: "anime-planet.com", href: `https://www.anime-planet.com/${kind}/${ids.animeplanet}` }
      : null,
    ids.tvdb ? { name: "TheTVDB", domain: "thetvdb.com", href: `https://thetvdb.com/dereferrer/series/${ids.tvdb}` } : null,
    ids.tmdb ? { name: "TMDB", domain: "themoviedb.org", href: `https://www.themoviedb.org/${ids.tmdbMovie ? "movie" : "tv"}/${ids.tmdb}` } : null,
    ids.imdb ? { name: "IMDB", domain: "imdb.com", href: `https://www.imdb.com/title/${ids.imdb}/` } : null,
    ids.anisearch ? { name: "aniSearch", domain: "anisearch.com", href: `https://www.anisearch.com/${kind}/${ids.anisearch}` } : null,
    ids.livechart ? { name: "LiveChart", domain: "livechart.me", href: `https://www.livechart.me/anime/${ids.livechart}` } : null,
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
export function MoreLinks(props: Props & { all?: boolean }) {
  const list = allSites(props).filter((s) => props.all || !MAIN.has(s.domain));
  if (!list.length) return null;
  return (
    <>
      <h3 className="detail__h">External links</h3>
      <div className="hero__genres">
        {list.map((s) => (
          <a key={s.name} className="chip" href={s.href} target="_blank" rel="noreferrer" aria-label={`${props.title} on ${s.name}`}>
            {s.name}
          </a>
        ))}
      </div>
    </>
  );
}
