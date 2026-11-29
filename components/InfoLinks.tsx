import type { SiteIds } from "@/lib/extras";
import type { Site } from "@/lib/manga/catalogs";

// Icon links to the same anime / manga on database sites (MyAnimeList, AniList…).
// A site only shows up when its id for this title is known, so every link lands
// on the right page.

function sites(kind: "anime" | "manga", id: number | null, ids: SiteIds): Site[] {
  const list: (Site | null)[] = [
    ids.mal ? { name: "MyAnimeList", domain: "myanimelist.net", href: `https://myanimelist.net/${kind}/${ids.mal}` } : null,
    id ? { name: "AniList", domain: "anilist.co", href: `https://anilist.co/${kind}/${id}` } : null,
    ids.anidb ? { name: "AniDB", domain: "anidb.net", href: `https://anidb.net/anime/${ids.anidb}` } : null,
    ids.kitsu ? { name: "Kitsu", domain: "kitsu.app", href: `https://kitsu.app/${kind}/${ids.kitsu}` } : null,
    ids.animeplanet
      ? { name: "Anime-Planet", domain: "anime-planet.com", href: `https://www.anime-planet.com/${kind}/${ids.animeplanet}` }
      : null,
  ];
  return list.filter((s): s is Site => !!s);
}

/**
 * `id`: the AniList id (null for a title that isn't on AniList). `more`: other databases
 * (MangaUpdates, MangaBaka, MangaDex…), after these; a site already listed isn't repeated.
 */
export default function InfoLinks({
  kind,
  id,
  title,
  ids,
  more = [],
}: {
  kind: "anime" | "manga";
  id: number | null;
  title: string;
  ids: SiteIds;
  more?: Site[];
}) {
  const list = sites(kind, id, ids);
  for (const s of more) if (!list.some((x) => x.domain === s.domain)) list.push(s);
  if (!list.length) return null;
  return (
    <div className="infolinks">
      {list.map((s) => (
        <a key={s.name} href={s.href} target="_blank" rel="noreferrer" title={s.name} aria-label={`${title} on ${s.name}`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`https://www.google.com/s2/favicons?domain=${s.domain}&sz=64`} alt="" width={20} height={20} loading="lazy" />
        </a>
      ))}
    </div>
  );
}
