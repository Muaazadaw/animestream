import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import Cover from "@/components/Cover";
import { CardListButton } from "@/components/ListStatusButton";
import { Icon } from "@/components/Menu";
import SearchFilters from "@/components/SearchFilters";
import SearchResultsLive from "@/components/SearchResultsLive";
import SearchMore from "@/components/SearchMore";
import { browseExternal, browseTotal, type Browse, type ExternalHit } from "@/lib/manga/external";
import { browseOf, externalEnabled, namesOf, requestParams as buildParams } from "@/lib/search-params";
import { norm } from "@/lib/manga/text";
import { bakaTerms } from "@/lib/search-genres";
import { mergeRanked } from "@/lib/search-merge";
import { raceTimeout } from "@/lib/timeout";
import {
  airedEpisodes,
  characterMedia,
  COMIC_FORMATS,
  COUNTRIES,
  currentSeason,
  FORMATS,
  GENRES,
  MANGA_FORMATS,
  getTags,
  mediaHref,
  formatLabel,
  prettyEnum,
  searchAnime,
  searchPeople,
  SOURCES,
  statusDot,
  titleOf,
} from "@/lib/anilist";

export const metadata: Metadata = { title: "Search" };

type Props = { searchParams: Promise<Record<string, string | undefined>> };

const SORTS: [string, string][] = [
  ["POPULARITY_DESC", "Most popular"],
  ["TRENDING_DESC", "Trending"],
  ["SCORE_DESC", "Highest rated"],
  ["START_DATE_DESC", "Newest"],
  ["START_DATE", "Oldest"],
  ["FAVOURITES_DESC", "Most favourited"],
  ["TITLE_ROMAJI", "Title A–Z"],
];
const STATUSES = ["RELEASING", "FINISHED", "NOT_YET_RELEASED", "HIATUS", "CANCELLED"];
const SEASONS = ["WINTER", "SPRING", "SUMMER", "FALL"];
const TYPES = [
  { id: "anime", label: "Anime", icon: "grid" },
  { id: "manga", label: "Manga", icon: "library" },
  { id: "staff", label: "Staff", icon: "user" },
  { id: "characters", label: "Characters", icon: "user" },
] as const;

const opt = (values: string[]) => values.map((v) => ({ value: v, label: prettyEnum(v) }));
const csv = (v?: string) => (v ? v.split(",").filter(Boolean) : []);

/**
 * "12,345 titles": MangaBaka's real count when manga from other sources are in the list, else AniList's. AniList's
 * count is left out when it only says 5,000 (it hasn't counted; see searchResult), so no count shows rather than a wrong one.
 */
async function ResultCount({
  anilistTotal,
  shown,
  hasNext,
  browse,
  external,
}: {
  anilistTotal: number;
  /** AniList cards on this page, and whether AniList has more pages. */
  shown: number;
  hasNext: boolean;
  browse: Browse | null;
  /** The other sources' first page, when it's listed (shared with OffAniList, so it's asked for once). */
  external: Promise<{ hits: ExternalHit[]; hasNext: boolean } | null> | null;
}) {
  // A short result list is counted by what's actually listed (AniList's own total isn't exact for small
  // searches, and the other sources add to it).
  if (!hasNext) {
    const ext = await external;
    // More of the other sources' pages to come: fall through to the catalogue's own count below.
    if (!ext?.hasNext) {
      const n = shown + (ext?.hits.length ?? 0);
      return n ? <>{n.toLocaleString("en-US")} {n === 1 ? "title" : "titles"}</> : null;
    }
  }
  const other = browse ? await browseTotal(browse).catch(() => 0) : 0;
  const n = Math.max(other, anilistTotal);
  if (!n) return null;
  return <>{n.toLocaleString("en-US")} titles</>;
}

/** A manga that isn't on AniList, read straight from a source; it joins AniList's cards in the same grid. */
function ExternalCard({ h }: { h: ExternalHit }) {
  return (
    <Link href={`/manga/${h.key}`} className="pcard">
      <span className="pcard__img">
        <Cover src={h.cover} title={h.title} />
        {h.score ? <span className="pcard__score">★ {(h.score / 10).toFixed(1)}</span> : null}
      </span>
      <span className="pcard__title">{h.title}</span>
      <span className="chips">
        <span>{h.format === "NOVEL" ? "Novel" : prettyEnum(h.format)}</span>
        {h.year ? <span>{h.year}</span> : null}
      </span>
    </Link>
  );
}

export default async function SearchPage({ searchParams }: Props) {
  const sp = await searchParams;
  // Older links used ?genre= / ?format=.
  if (sp.genre && !sp.genres) sp.genres = sp.genre;
  if (sp.format && !sp.formats) sp.formats = sp.format;
  delete sp.genre;
  delete sp.format;

  const type = sp.type === "staff" || sp.type === "characters" || sp.type === "manga" ? sp.type : "anime";
  const media = type === "anime" || type === "manga";
  const manga = type === "manga";
  // Media searches load page after page as you scroll (components/SearchMore); only people searches and a
  // character's list still have page buttons.
  const page = media && !sp.character ? 1 : Math.max(1, Number(sp.page) || 1);
  const pageHref = (p: number) => {
    const qs = new URLSearchParams(Object.entries(sp).filter(([k, v]) => v && k !== "page") as [string, string][]);
    if (p > 1) qs.set("page", String(p));
    return `/search${qs.size ? `?${qs}` : ""}`;
  };
  const typeHref = (t: string) => {
    const qs = new URLSearchParams();
    if (sp.q) qs.set("q", sp.q);
    if (t !== "anime") qs.set("type", t);
    // Anime ⇄ Manga keeps the character.
    if (sp.character && (t === "anime" || t === "manga")) qs.set("character", sp.character);
    return `/search${qs.size ? `?${qs}` : ""}`;
  };

  // ?character=<id>: everything that character is in (from a character's link), instead of a search.
  const characterId = media ? Number(sp.character) || null : null;
  const requestParams = buildParams({ ...sp, type }, page);
  // AniList allows the site's shared proxy only 30 requests a minute. If it's busy, stop
  // waiting after a moment and let the visitor's browser fetch the results instead
  // (components/SearchResultsLive), so a search still works rather than turning into
  // "Something went wrong". A backgrounded request can still fill the cache for next time.
  const [anime, people, tags] = await Promise.all([
    characterId
      ? raceTimeout(characterMedia(characterId, manga ? "MANGA" : "ANIME", page), 1800, "character search")
      : media
      ? raceTimeout(searchAnime(requestParams), 6000, "search")
      : null,
    !media ? raceTimeout(searchPeople(type as "staff" | "characters", sp.q, page), 1800, "people search") : null,
    type === "anime" && !characterId ? raceTimeout(getTags(), 1500, "search tags").then((t) => t ?? []) : [],
  ]);
  const failed = characterId ? !anime : media ? !anime : !people;
  const characterName = anime && "name" in anime ? anime.name : null;
  const novelSearch = csv(sp.formats).includes("NOVEL");
  // Manga searches also list titles from other sources (MangaBaka's catalogue, and the sites' own searches
  // on a first-page name search). Filters MangaBaka can't apply (see externalEnabled) turn them off.
  const externalSearch = !!(manga && !characterId && externalEnabled({ ...sp, type }));
  const hasNext = (anime ?? people)?.pageInfo.hasNextPage ?? false;
  // How many titles the search matched on AniList (the off-AniList matches below it aren't counted).
  const total = anime && "pageInfo" in anime ? (anime.pageInfo as { total?: number }).total ?? 0 : 0;
  // With the off-AniList search still to come, "nothing matched" is its call (see OffAniList).
  const empty = !failed && (media ? anime?.media.length === 0 : people?.people.length === 0) && !externalSearch;
  const browse = browseOf({ ...sp, type }, 1);
  // The rest of the query for the scrolling pages (every filter; the page number is added per page).
  const moreQuery = new URLSearchParams(Object.entries({ ...sp, type }).filter(([k, v]) => v && k !== "page" && k !== "character") as [string, string][]).toString();
  // Other sources' titles: the rated ones sit among AniList's by score, the unrated ones follow once AniList's
  // results have run out (here, on the first page, when that's already so).
  const external = externalSearch && !failed ? browseExternal(browse, namesOf(anime?.media ?? [])).catch(() => null) : null;
  const first = external ? await raceTimeout(external, 4000, "other sources").catch(() => null) : null;
  const sort = sp.sort || (sp.q ? "" : "POPULARITY_DESC");
  // AniList answers a name of everyday words with pages of look-alikes: a title called exactly that goes before them.
  const exact = hasNext && sp.q && !sp.sort ? (first?.hits.filter((h) => norm(h.title) === norm(sp.q!)) ?? []) : [];
  const others = first?.hits.filter((h) => !exact.includes(h)) ?? [];
  const items = [...exact.map((x) => ({ x })), ...mergeRanked(anime?.media ?? [], others.filter((h) => h.score), sort)];
  const unrated = !hasNext ? others.filter((h) => !h.score) : [];
  const offAniList = !hasNext && externalSearch;

  const pager = (
    <div className="spager">
      {page > 1 ? (
        <Link className="spager__btn" href={pageHref(page - 1)} aria-label="Previous page">
          <Icon name="prev" size={14} />
        </Link>
      ) : (
        <span className="spager__btn is-disabled">
          <Icon name="prev" size={14} />
        </span>
      )}
      {hasNext ? (
        <Link className="spager__btn" href={pageHref(page + 1)} aria-label="Next page">
          <Icon name="next" size={14} />
        </Link>
      ) : (
        <span className="spager__btn is-disabled">
          <Icon name="next" size={14} />
        </span>
      )}
    </div>
  );

  return (
    <div className="container page search-page">
      <div className="search-page__head">
        <div>
          {manga && sp.sort === "TRENDING_DESC" && !sp.q ? (
            <>
              <h1>Trending manga</h1>
              <p>What people are reading right now.</p>
            </>
          ) : (
            <>
              <h1>Search</h1>
              <p>{manga ? "Filter by genre, theme, format and more" : "Filter by genre, tag, season and more"}</p>
            </>
          )}
        </div>
        <nav className="search-page__types">
          {TYPES.map((t) => (
            <Link key={t.id} href={typeHref(t.id)} className={type === t.id ? "is-active" : ""}>
              <Icon name={t.icon} size={14} /> {t.label}
            </Link>
          ))}
        </nav>
      </div>

      {sp.q ? (
        <div className="search-page__query">
          Results for <strong>“{sp.q}”</strong>
          <Link href={(() => {
            const qs = new URLSearchParams(Object.entries(sp).filter(([k, v]) => v && k !== "q" && k !== "page") as [string, string][]);
            return `/search${qs.size ? `?${qs}` : ""}`;
          })()} aria-label="Clear search">
            <Icon name="close" size={13} />
          </Link>
        </div>
      ) : null}

      {characterId ? (
        <div className="search-page__chips">
          <Link href={manga ? "/search?type=manga" : "/search"} className="search-page__chip" aria-label="Clear character">
            Character: {characterName ?? `#${characterId}`} <Icon name="close" size={11} />
          </Link>
        </div>
      ) : media ? (
        <SearchFilters
          values={Object.fromEntries(Object.entries(sp).filter(([, v]) => v)) as Record<string, string>}
          genres={GENRES.map((g) => ({ value: g, label: g }))}
          tags={tags.map((t) => ({ value: t.name, label: t.name, group: t.category.split("-")[0] }))}
          formats={opt(manga ? [...MANGA_FORMATS, ...COMIC_FORMATS] : FORMATS)}
          statuses={opt(STATUSES)}
          sorts={SORTS.map(([value, label]) => ({ value, label }))}
          sortLabel={sp.q ? "Season order" : "Most popular"}
          sources={opt(SOURCES)}
          countries={COUNTRIES.map(([value, label]) => ({ value, label }))}
          seasons={manga ? [] : opt(SEASONS)}
        />
      ) : null}

      <div className="search-page__bar">
        <span className="muted">
          {media && !characterId ? (
            <Suspense fallback={null}>
              <ResultCount
                anilistTotal={total}
                shown={anime?.media.length ?? 0}
                hasNext={hasNext}
                // MangaBaka's count includes titles AniList lists too, so it only stands for searches it can count in full.
                browse={externalSearch && !browse.yearFrom && !browse.yearTo && !bakaTerms(browse.exclude).tags.length && !browse.country && !browse.minScore && !browse.maxScore ? browse : null}
                external={external}
              />
            </Suspense>
          ) : null}
        </span>
        {!media || characterId ? pager : null}
      </div>

      {failed ? (
        media && !characterId ? (
          <SearchResultsLive params={requestParams} query={moreQuery} sort={sort} manga={manga} />
        ) : (
          <p className="empty">Search didn&apos;t answer. It may be busy for a moment; refresh to try again.</p>
        )
      ) : empty ? (
        <p className="empty">Nothing matched. Try fewer filters.</p>
      ) : media ? (
        <div className="latest__grid">
          {[...items, ...unrated.map((x) => ({ x }))].map((item, i) => {
            if (item.x) return <ExternalCard key={item.x.key} h={item.x} />;
            const m = item.a!;
            const eps = manga ? m.chapters : (m.episodes ?? airedEpisodes(m));
            return (
              <Link key={m.id} href={mediaHref(m)} className="pcard">
                <span className="pcard__img">
                  {/* The first rows are on screen at once: no waiting for the lazy loader. */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={m.coverImage.large ?? undefined} alt="" loading={i < 8 ? "eager" : "lazy"} decoding="async" />
                  {m.averageScore ? <span className="pcard__score">★ {(m.averageScore / 10).toFixed(1)}</span> : null}
                  <CardListButton media={m} />
                </span>
                <span className="pcard__title">
                  <i className={`dot ${statusDot(m.status)}`} />
                  {titleOf(m.title)}
                </span>
                <span className="chips">
                  {/* A plain count: "12 eps" / "116 ch"; a one-episode film needs none. */}
                  {eps && (manga || eps > 1) ? <span>{eps} {manga ? "ch" : "eps"}</span> : null}
                  {m.format ? <span>{formatLabel(m)}</span> : null}
                  {m.seasonYear ? <span>{m.seasonYear}</span> : null}
                </span>
              </Link>
            );
          })}
          {!characterId && !failed ? (
            // Keyed by the search: new filters start their pages afresh instead of adding to the last search's.
            <SearchMore
              key={moreQuery}
              query={moreQuery}
              params={requestParams}
              shownIds={anime!.media.map((m) => m.id)}
              shownKeys={[...items, ...unrated.map((x) => ({ x }))].flatMap((i) => i.x?.key ?? [])}
              manga={manga}
              // The other sources took too long for the first page: it is asked for again below AniList's results.
              hasMore={hasNext || (first ? first.hasNext : offAniList)}
              extStart={offAniList ? (first ? 2 : 1) : 0}
              sort={sort}
              shown={items.length + unrated.length}
            />
          ) : null}
        </div>
      ) : (
        <div className="latest__grid">
          {people!.people.map((p) => (
            <a
              key={p.id}
              href={type === "characters" ? `/search?character=${p.id}` : `https://anilist.co/staff/${p.id}`}
              {...(type === "characters" ? {} : { target: "_blank", rel: "noreferrer" })}
              className="pcard"
            >
              <span className="pcard__img">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={p.image ?? undefined} alt="" loading="lazy" />
                <span className="pcard__score">
                  <Icon name="heart" size={12} /> {p.favourites.toLocaleString()}
                </span>
              </span>
              <span className="pcard__title">{p.name}</span>
              {p.sub ? <span className="pcard__sub">{p.sub}</span> : null}
            </a>
          ))}
        </div>
      )}

      {!media || characterId ? (page > 1 || hasNext) : false ? (
        <div className="pager">
          {page > 1 ? (
            <Link className="btn btn--sm" href={pageHref(page - 1)}>
              <Icon name="prev" size={14} /> Prev
            </Link>
          ) : (
            <span className="btn btn--sm btn--disabled">
              <Icon name="prev" size={14} /> Prev
            </span>
          )}
          {hasNext ? (
            <Link className="btn btn--sm" href={pageHref(page + 1)}>
              Next <Icon name="next" size={14} />
            </Link>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
