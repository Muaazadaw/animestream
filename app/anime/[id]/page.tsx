import type { Metadata } from "next";
import { cache, Suspense, type ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import AnimeCard from "@/components/AnimeCard";
import Artwork from "@/components/Artwork";
import Characters from "@/components/Characters";
import Countdown from "@/components/Countdown";
import EpisodeStrip from "@/components/EpisodeStrip";
import Row from "@/components/Row";
import Trailer from "@/components/Trailer";
import { oneHarem } from "@/lib/search-genres";
import ListStatusButton from "@/components/ListStatusButton";
import InfoLinks, { MoreLinks } from "@/components/InfoLinks";
import { ReadMore } from "@/components/MangaDetail";
import { Icon } from "@/components/Menu";
import { Magnetic } from "@/components/Motion";
import { RowSkeleton } from "@/components/Skeletons";
import { getArtwork, getCharacters, getEpisodeMeta, getMalScore, getShowArt, getSiteIds, type EpisodeMeta, type SiteIds } from "@/lib/extras";
import { airedEpisodes, COUNTRIES, getAnime, plainText, prettyEnum, titleOf, type MediaCard, type MediaDetail } from "@/lib/anilist";
import { background } from "@/lib/cache";
import { raceTimeout, withTimeout } from "@/lib/timeout";
import { episodesFor, toAnimeRef } from "@/lib/sources";
import BusyRetry from "@/components/BusyRetry";
import WatchWarm from "@/components/WatchWarm";

type Props = { params: Promise<{ id: string }> };

/** The detail is the page's reason to exist, but a stalled AniList shouldn't hang it. */
const DETAIL_WAIT_MS = 6000;
/** Extra sections (episode titles, cast, links, art) stream in: give them a moment, then move on. */
const EXTRA_WAIT_MS = 2500;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const m = await raceTimeout(getAnime(Number((await params).id)), 2500, "anime metadata");
  return m ? { title: titleOf(m.title), description: plainText(m.description).slice(0, 160) } : {};
}

const COUNTRY_NAMES = new Map(COUNTRIES);

type AboutExtra = { dubs?: number; mal?: number | null; ids?: SiteIds };

/** Miruro-style "About this anime" card: facts (only those with a value), genres, themes, external links. */
function AboutCard({ m, extra = {} }: { m: MediaDetail; extra?: AboutExtra }) {
  const aired = airedEpisodes(m);
  const subs = m.episodes ?? aired;
  const start = m.startDate.year
    ? new Date(m.startDate.year, (m.startDate.month ?? 1) - 1, m.startDate.day ?? 1).toLocaleDateString("en-US", {
        year: "numeric",
        month: "short",
        day: m.startDate.day ? "numeric" : undefined,
      })
    : null;
  const studios = [...new Set((m.allStudios ?? m.studios).nodes.map((s) => s.name))];
  const rows: [string, ReactNode][] = [
    ["Episodes", subs ? <>{subs} Sub{extra.dubs ? <span className="about__dim">&nbsp;&nbsp;{extra.dubs} Dub</span> : null}</> : null],
    ["Aired", start],
    ["Source", m.source ? prettyEnum(m.source) : null],
    ["Country", m.countryOfOrigin ? (COUNTRY_NAMES.get(m.countryOfOrigin) ?? m.countryOfOrigin) : null],
    ["AniList score", m.averageScore ? `${(m.averageScore / 10).toFixed(1)} / 10` : null],
    ["MAL score", extra.mal ? `${extra.mal.toFixed(2)} / 10` : null],
    ["Popularity", m.popularity ? `${m.popularity.toLocaleString("en-US")} users` : null],
    ["Studios", studios.length ? studios.join(", ") : null],
  ];
  const tagNames = (m.tags ?? [])
    .filter((t) => !t.isMediaSpoiler && !t.isGeneralSpoiler)
    .sort((x, y) => (y.rank ?? 0) - (x.rank ?? 0))
    .map((t) => oneHarem(t.name));
  const themes = [...new Set(tagNames)].slice(0, 8);
  return (
    <div className="dabout__card about">
      <dl className="about__rows">
        {rows
          .filter(([, v]) => v !== null && v !== "")
          .map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
      </dl>
      {m.genres.length ? (
        <>
          <h3 className="detail__h">Genres</h3>
          <div className="hero__genres">
            {m.genres.map((g) => (
              <Link key={g} className="chip" href={`/search?genres=${encodeURIComponent(g)}`}>
                {g}
              </Link>
            ))}
          </div>
        </>
      ) : null}
      {themes.length ? (
        <>
          <h3 className="detail__h">Themes</h3>
          <div className="hero__genres">
            {themes.map((t) => (
              <Link key={t} className="chip" href={`/search?tags=${encodeURIComponent(t)}`}>
                {t}
              </Link>
            ))}
          </div>
        </>
      ) : null}
      <MoreLinks kind="anime" id={m.id} title={titleOf(m.title)} ids={extra.ids ?? { mal: m.idMal ?? null }} />
    </div>
  );
}

/** The card with what takes a lookup or two: the dub count, the MAL score and the other sites' ids. Never held up long. */
async function AnimeAbout({ m }: { m: MediaDetail }) {
  const [dubs, ids] = await Promise.all([
    raceTimeout(
      episodesFor(toAnimeRef(m)).then((all) => Math.max(0, ...all.map((p) => p.episodes.filter((e) => e.dub).length))),
      EXTRA_WAIT_MS,
      "dub count",
    ).catch(() => 0),
    raceTimeout(getSiteIds(m.id, m.idMal ?? null, m), EXTRA_WAIT_MS, "site ids").catch(() => null),
  ]);
  const malId = ids?.mal ?? m.idMal ?? null;
  const mal = malId ? await raceTimeout(getMalScore(malId), EXTRA_WAIT_MS, "mal score").catch(() => null) : null;
  return <AboutCard m={m} extra={{ dubs: dubs ?? 0, mal, ids: ids ?? { mal: malId } }} />;
}

async function AnimeCharacters({ id }: { id: number }) {
  const characters = (await raceTimeout(getCharacters(id), EXTRA_WAIT_MS * 2, "characters")) ?? [];
  return characters.length > 0 ? <Characters characters={characters} /> : null;
}

// Episode titles and stills (ani.zip), shared by the episode strip and the artwork. ani.zip can
// take as long as it likes for a title it has never seen: the strip renders without them first
// (episode numbers only) and the details arrive on the next visit, cached.
const episodeMeta = cache((m: MediaDetail) => {
  // Left to finish in the background when it's slow, so the next visit has it.
  const work = getEpisodeMeta(m);
  background(work);
  return raceTimeout(work, EXTRA_WAIT_MS, "episode details").then((r) => r ?? ({} as Record<number, EpisodeMeta>));
});

/** The aired episodes, newest first, as thumbnails that open the player. */
async function AnimeEpisodes({ m }: { m: MediaDetail }) {
  const aired = airedEpisodes(m);
  if (aired < 1) return null;
  const meta = await episodeMeta(m);
  const numbers = Array.from({ length: Math.min(aired, 30) }, (_, i) => aired - i);
  const date = (d?: string) =>
    d ? new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : null;
  return (
    <EpisodeStrip
      animeId={m.id}
      duration={m.duration ?? null}
      episodes={numbers.map((n) => ({
        number: n,
        title: meta[n]?.title ?? null,
        image: meta[n]?.image ?? null,
        date: date(meta[n]?.airDate),
        length: meta[n]?.runtime ?? null,
      }))}
    />
  );
}

async function AnimeArtwork({ m }: { m: MediaDetail }) {
  const artwork = await episodeMeta(m)
    .then((eps) => raceTimeout(getArtwork(m, eps), EXTRA_WAIT_MS, "artwork"))
    .catch(() => null);
  return artwork ? <Artwork images={artwork} /> : null;
}

export default async function AnimePage({ params }: Props) {
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  let m: MediaDetail | null;
  try {
    m = await withTimeout(getAnime(id), DETAIL_WAIT_MS, "anime");
  } catch (e) {
    // AniList rate-limited this one (a title nobody has opened yet): offer a retry instead of
    // the generic "something went wrong" screen.
    console.error("[anime] detail failed", String(e).slice(0, 200));
    return <BusyRetry />;
  }
  if (!m) notFound();

  // Warm the player's episode lists while the page is being read, so pressing an episode does
  // not wait on every stream source: by the time they get there the answers are cached.
  if (airedEpisodes(m) > 0) background(episodesFor(toAnimeRef(m)));

  const title = titleOf(m.title);
  const aired = airedEpisodes(m);
  // TMDB's backdrop first (sharper, and it loads where AniList's image server is blocked or flaky); AniList's banner
  // when TMDB has none. Never waited on for long: the first lookup of a show is cached for the next visit.
  const backdrop = (await raceTimeout(getShowArt(m).then((a) => a.backdrop).catch(() => null), 1500, "show backdrop")) ?? m.bannerImage;
  const relations = m.relations.edges.filter((e) => e.node.type === "ANIME");
  const recs = m.recommendations.nodes.map((n) => n.mediaRecommendation).filter(Boolean) as MediaCard[];
  const start = m.startDate.year
    ? new Date(m.startDate.year, (m.startDate.month ?? 1) - 1, m.startDate.day ?? 1).toLocaleDateString("en-US", {
        year: "numeric",
        month: "short",
        day: m.startDate.day ? "numeric" : undefined,
      })
    : null;

  const facts: [string, string | number | null][] = [
    ["Format", prettyEnum(m.format)],
    ["Episodes", m.episodes ?? (aired ? `${aired}+` : "?")],
    ["Duration", m.duration ? `${m.duration} min` : null],
    ["Status", prettyEnum(m.status)],
    ["Season", m.season ? `${prettyEnum(m.season)} ${m.seasonYear ?? ""}` : null],
    ["Aired", start],
    ["Studio", m.studios.nodes.map((s) => s.name).join(", ") || null],
    ["Source", prettyEnum(m.source)],
    ["Score", m.averageScore ? `★ ${(m.averageScore / 10).toFixed(1)}` : null],
    ["Popularity", m.popularity?.toLocaleString() ?? null],
  ];

  const status = m.status === "RELEASING" ? "Airing" : m.status === "NOT_YET_RELEASED" ? "Upcoming" : prettyEnum(m.status);

  return (
    <div className="detail">
      <div
        className="detail__banner"
        style={{
          backgroundImage: backdrop ? `url(${backdrop})` : undefined,
          backgroundColor: m.coverImage.color ?? undefined,
        }}
      />
      <div className="container detail__main detail__main--wide">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="detail__cover" src={m.coverImage.extraLarge ?? m.coverImage.large ?? undefined} alt={title} />
        <div className="detail__info">
          <h1>{title}</h1>
          {m.title.native ? <div className="detail__native">{m.title.native}</div> : null}
          {/* Status, format, season, length and score on one line. */}
          <div className="dmeta">
            {status ? <span className={`dmeta__status dmeta__status--${m.status?.toLowerCase()}`}>{status}</span> : null}
            {m.format ? (
              <span>
                <Icon name="monitor" size={14} /> {prettyEnum(m.format)}
              </span>
            ) : null}
            {m.season || m.seasonYear ? (
              <span>
                <Icon name="calendar" size={14} /> {[prettyEnum(m.season), m.seasonYear].filter(Boolean).join(" ")}
              </span>
            ) : null}
            {m.duration ? <span>{m.duration} min</span> : null}
            {m.averageScore ? <span>★ {(m.averageScore / 10).toFixed(1)}</span> : null}
          </div>
          {m.nextAiringEpisode ? (
            <div className="airing">
              Episode {m.nextAiringEpisode.episode} airs in <Countdown at={m.nextAiringEpisode.airingAt} />
            </div>
          ) : null}
          <div className="hero__actions">
            {aired > 0 ? (
              <Magnetic>
                <Link href={`/watch/${m.id}`} className="hbtn hbtn--white">
                  <Icon name="play" size={16} /> Watch Now
                </Link>
              </Magnetic>
            ) : (
              <span className="btn btn--disabled">Not yet aired</span>
            )}
            <ListStatusButton
              item={{ id: m.id, title, cover: m.coverImage.large, format: m.format, episodes: m.episodes }}
              className="lstatus--hero"
            />
            <InfoLinks kind="anime" id={m.id} title={title} ids={{ mal: m.idMal ?? null }} />
          </div>
          <h3 className="detail__h">Synopsis</h3>
          <ReadMore text={plainText(m.description)} />
        </div>
      </div>

      <div className="container">
        <Suspense fallback={<RowSkeleton />}>
          <AnimeEpisodes m={m} />
        </Suspense>

        {/* About on the left, the cast and the trailer beside it. */}
        <div className="dabout">
          <section className="dabout__facts">
            <h2>About this anime</h2>
            <Suspense fallback={<AboutCard m={m} />}>
              <AnimeAbout m={m} />
            </Suspense>
          </section>
          <div className="dabout__cast">
            <Suspense fallback={null}>
              <AnimeCharacters id={m.id} />
            </Suspense>
            {m.trailer?.site === "youtube" ? <Trailer youtubeId={m.trailer.id} title={title} /> : null}
          </div>
        </div>

        <Suspense fallback={null}>
          <AnimeArtwork m={m} />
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
      {/* Warms the player's data while the visitor reads, so Watch opens instantly. */}
      {aired > 0 ? <WatchWarm id={m.id} /> : null}
    </div>
  );
}
