import type { Metadata } from "next";
import { Suspense, cache } from "react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import AnimeCard from "@/components/AnimeCard";
import Characters from "@/components/Characters";
import InfoLinks, { MoreLinks } from "@/components/InfoLinks";
import { ChapterList, MangaActions, ReadMore } from "@/components/MangaDetail";
import Row from "@/components/Row";
import TagCloud, { TagCloudSkeleton } from "@/components/TagCloud";
import { getCharacters, getMangaSiteIds } from "@/lib/extras";
import { formatLabel, getManga, plainText, prettyEnum, titleOf, type MediaCard, type MediaDetail } from "@/lib/anilist";
import { catalogInfo, englishTitle } from "@/lib/manga/catalogs";
import { discoverChapters } from "@/lib/manga/discover";
import { getExternal, isExternalKey } from "@/lib/manga/external";
import { findMangaDexId } from "@/lib/manga/mangadex";
import { crudeTag, oneHarem } from "@/lib/search-genres";
import { raceTimeout, withTimeout } from "@/lib/timeout";
import BusyRetry from "@/components/BusyRetry";
import ExternalManga from "./ExternalManga";

type Props = { params: Promise<{ id: string }> };

/** A page that can't be rendered without this: long enough for a slow proxy, short enough to fail over. */
const DETAIL_WAIT_MS = 6000;
/** External lookups (site ids, MangaDex, cast) fill in after the page, or not at all. */
const EXTRA_WAIT_MS = 2500;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const key = decodeURIComponent((await params).id);
  if (isExternalKey(key)) {
    const e = await raceTimeout(getExternal(key), EXTRA_WAIT_MS, "manga metadata");
    return e ? { title: e.title } : {};
  }
  const m = await raceTimeout(getManga(Number(key)), 2500, "manga metadata");
  return m ? { title: await mangaTitle(m), description: plainText(m.description).slice(0, 160) } : {};
}

/** The title shown: AniList's English one, else MangaBaka's English one, else AniList's own pick (usually romaji). */
const mangaTitle = cache(async (m: MediaDetail) => {
  if (m.title.english) return m.title.english;
  const names = [m.title.romaji, m.title.native].filter((t): t is string => !!t);
  return (await raceTimeout(englishTitle(names, m.id), EXTRA_WAIT_MS, "manga english title")) ?? titleOf(m.title);
});

/** The sites this manga is on and its tags (MangaBaka matched by the AniList id), looked up once for the icons, the "External links" chips and the tags. */
const mangaSites = cache(async (m: MediaDetail) => {
  const names = [m.title.english, m.title.romaji, m.title.native].filter((t): t is string => !!t);
  const [siteIds, catalog] = await Promise.all([
    raceTimeout(getMangaSiteIds(m.idMal), EXTRA_WAIT_MS, "manga site ids"),
    raceTimeout(
      findMangaDexId(m.id, m.title)
        .catch(() => null)
        .then((md) => catalogInfo(names, { mangadex: md, mal: m.idMal ?? null }, m.id)),
      EXTRA_WAIT_MS,
      "manga catalog",
    ),
  ]);
  return { ids: siteIds ?? { mal: m.idMal ?? null }, more: catalog?.links, tags: catalog?.tags };
});

/** The icons: AniList and MyAnimeList. */
async function MangaLinks({ m, title }: { m: MediaDetail; title: string }) {
  const { ids, more } = await mangaSites(m);
  return <InfoLinks kind="manga" id={m.id} title={title} ids={ids} more={more} />;
}

/** Every other site (MangaBuddy, MangaBaka, Kitsu, MangaUpdates, MangaDex…) as text chips. */
async function MangaMoreLinks({ m, title }: { m: MediaDetail; title: string }) {
  const { ids, more } = await mangaSites(m);
  return <MoreLinks kind="manga" id={m.id} title={title} ids={ids} more={more} />;
}

/** MangaBaka's tags say the most about a title; AniList's stand in when it doesn't answer or know the title. */
async function MangaTags({ m }: { m: MediaDetail }) {
  const found = (await mangaSites(m)).tags;
  const own = (m.tags ?? []).filter((t) => !t.isMediaSpoiler && !t.isGeneralSpoiler && !crudeTag(t.name)).map((t) => oneHarem(t.name));
  const tags = [...new Set(found?.length ? found : own)].filter((t) => !m.genres.includes(t));
  return tags.length ? <TagCloud tags={tags} /> : null;
}

/** Characters take a few requests; they fill in after the rest of the page. */
async function MangaCharacters({ id }: { id: number }) {
  const characters = (await raceTimeout(getCharacters(id), EXTRA_WAIT_MS * 2, "characters")) ?? [];
  return characters.length > 0 ? <Characters characters={characters} manga /> : null;
}

/** Staff names for the given roles ("Story", "Art", "Story & Art"). */
function staffFor(edges: { role: string; node: { name: { full: string } } }[], match: RegExp) {
  return [...new Set(edges.filter((e) => match.test(e.role)).map((e) => e.node.name.full))].join(", ") || null;
}

export default async function MangaPage({ params }: Props) {
  const key = decodeURIComponent((await params).id);
  // A title that isn't on AniList, read straight from a source (unless the source knows its AniList page).
  if (isExternalKey(key)) {
    let e: Awaited<ReturnType<typeof getExternal>>;
    try {
      e = await withTimeout(getExternal(key), DETAIL_WAIT_MS, "external manga");
    } catch (err) {
      console.error("[manga] source failed", String(err).slice(0, 200));
      return <BusyRetry what="this manga" />;
    }
    if (!e && key.startsWith("mf-")) {
      // An old MangaFire card (it's no longer a source of titles): say so instead of a bare 404.
      return (
        <div className="container page center">
          <h1 className="page__title">MangaFire isn&apos;t a title source any more</h1>
          <p className="empty">This card is from an older list. Search the manga by name to read it from another source.</p>
          <p>
            <Link href="/manga">← Back to manga</Link>
          </p>
        </div>
      );
    }
    if (!e) notFound();
    if (e.anilistId) {
      // Its AniList page, if that answers now (the answer is kept, so the page we send them to
      // opens at once). When AniList is slow or hasn't got the title yet, the source's own page
      // opens instead of an error.
      const there = await withTimeout(getManga(e.anilistId), 4000, "manga on AniList").catch(() => null);
      if (there) redirect(`/manga/${e.anilistId}`);
    }
    return <ExternalManga m={e} />;
  }
  const id = Number(key);
  if (!Number.isInteger(id)) notFound();
  let m: MediaDetail | null;
  try {
    m = await withTimeout(getManga(id), DETAIL_WAIT_MS, "manga");
  } catch (e) {
    // Rate-limited AniList for a title nobody has opened yet: retry instead of a generic error.
    console.error("[manga] detail failed", String(e).slice(0, 200));
    return <BusyRetry what="this manga" />;
  }
  if (!m) notFound();

  const title = await mangaTitle(m);
  const saved = { id: m.id, title, cover: m.coverImage.large, format: m.format, countryOfOrigin: m.countryOfOrigin ?? null, type: "MANGA" as const, chapters: m.chapters ?? null };
  // Start reading the chapter sources now, in the background: the browser asks for the chapter
  // list as soon as the page is in, and whatever answered by then paints without a wait.
  void discoverChapters(m.id).catch(() => {});
  const staff = m.staff?.edges ?? [];
  const author = staffFor(staff, /story/i);
  const art = staffFor(staff, /art/i);
  const alt = [m.title.english, m.title.romaji, m.title.native, ...(m.synonyms ?? [])].filter(
    (t, i, a): t is string => !!t && t !== title && a.indexOf(t) === i && !/[Ѐ-ӿ؀-ۿ]/.test(t),
  );
  const relations = m.relations.edges;
  const recs = m.recommendations.nodes.map((n) => n.mediaRecommendation).filter(Boolean) as MediaCard[];
  const format = formatLabel(m);

  const facts: [string, string | number | null][] = [
    ["Type", format],
    ["Status", prettyEnum(m.status)],
    ["Published", m.startDate.year ? String(m.startDate.year) : null],
    ["Chapters", m.chapters ?? (m.status === "RELEASING" ? "Ongoing" : null)],
    ["Volumes", m.volumes ?? null],
    ["Author", author],
    ["Art", art && art !== author ? art : null],
    ["Score", m.averageScore ? `★ ${(m.averageScore / 10).toFixed(1)}` : null],
    ["Popularity", m.popularity?.toLocaleString() ?? null],
  ];

  return (
    <div className="detail manga-detail">
      <div
        className="detail__banner"
        style={{
          backgroundImage: m.bannerImage ? `url(${m.bannerImage})` : `url(${m.coverImage.extraLarge ?? m.coverImage.large})`,
          backgroundColor: m.coverImage.color ?? undefined,
        }}
        data-blur={m.bannerImage ? undefined : ""}
      />
      <div className="container detail__main">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="detail__cover" src={m.coverImage.extraLarge ?? m.coverImage.large ?? undefined} alt={title} />
        <div className="detail__info">
          <div className="hero__chips mchips">
            <span>{format || "Manga"}</span>
            {m.status ? <span>{prettyEnum(m.status)}</span> : null}
            {m.startDate.year ? <span>{m.startDate.year}</span> : null}
            {m.averageScore ? <span className="mchips__score">★ {(m.averageScore / 10).toFixed(1)}</span> : null}
          </div>
          <h1>{title}</h1>
          {alt.length ? <div className="detail__native">{alt.slice(0, 4).join(" · ")}</div> : null}
          <MangaActions manga={saved} />
          <div className="hero__genres">
            {m.genres.map((g) => (
              <Link key={g} className="chip" href={`/search?type=manga&genres=${encodeURIComponent(g)}`}>
                {g}
              </Link>
            ))}
          </div>
          <ReadMore text={plainText(m.description)} />
          <Suspense fallback={<TagCloudSkeleton />}>
            <MangaTags m={m} />
          </Suspense>
          {/* The page shows straight away; the other sites' links (a few seconds' lookups) stream in. */}
          <Suspense fallback={<InfoLinks kind="manga" id={m.id} title={title} ids={{ mal: m.idMal ?? null }} />}>
            <MangaLinks m={m} title={title} />
          </Suspense>
        </div>
        <aside className="facts">
          {facts
            .filter(([, v]) => v !== null && v !== "")
            .map(([k, v]) => (
              <div key={k}>
                <span>{k}</span>
                <strong>{v}</strong>
              </div>
            ))}
          <Suspense fallback={null}>
            <MangaMoreLinks m={m} title={title} />
          </Suspense>
        </aside>
      </div>

      <div className="container">
        <ChapterList manga={saved} novel={m.format === "NOVEL"} />

        <Suspense fallback={null}>
          <MangaCharacters id={m.id} />
        </Suspense>

        {relations.length > 0 ? (
          <Row title="Related" size="sm">
            {relations.map((r) => (
              <AnimeCard key={r.node.id} anime={r.node} badge={prettyEnum(r.relationType)} />
            ))}
          </Row>
        ) : null}

        {recs.length > 0 ? (
          <Row title="More like this" size="sm">
            {recs.map((r) => (
              <AnimeCard key={r.id} anime={r} />
            ))}
          </Row>
        ) : null}
      </div>
    </div>
  );
}
