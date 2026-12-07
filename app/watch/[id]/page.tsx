import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getAnime, getSeasonChain, prettyEnum, titleOf, type MediaCard } from "@/lib/anilist";
import type { SideMedia } from "@/components/SideMediaList";
import { getEpisodeMeta, getShowArt } from "@/lib/extras";
import { episodesFor, toAnimeRef, withTimeout } from "@/lib/sources";
import WatchClient, { type Season } from "./WatchClient";

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ep?: string; source?: string; audio?: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const m = await getAnime(Number((await params).id));
  return m ? { title: `Watch ${titleOf(m.title)}` } : {};
}

export default async function WatchPage({ params, searchParams }: Props) {
  const id = Number((await params).id);
  const sp = await searchParams;
  if (!Number.isInteger(id)) notFound();
  const m = await getAnime(id);
  if (!m) notFound();

  const title = titleOf(m.title);
  // Episode titles/stills are nice to have: don't wait more than a few seconds for them.
  // Everything the player needs loads at once; each part gives up after a few seconds rather than
  // hold the whole page up (the answer stays cached and joins on the next visit).
  const [providers, meta, art, chain] = await Promise.all([
    episodesFor(toAnimeRef(m)),
    withTimeout(getEpisodeMeta(m), 4000, "episode details").catch(() => ({})),
    // The show's backdrop and logo: the player's loading screen and spoiler-safe cover.
    withTimeout(getShowArt(m), 4000, "show art").catch(() => ({ backdrop: null, logo: null })),
    // The whole franchise through prequels and sequels, in release order.
    withTimeout(getSeasonChain(m), 5000, "seasons").catch(() => []),
  ]);
  const ordered = (chain.some((c) => c.id === m.id) ? chain : [m]).map((c) => ({
    id: c.id,
    title: titleOf(c.title),
    cover: c.bannerImage ?? c.coverImage.extraLarge,
    format: c.format,
    year: c.seasonYear ?? null,
    ...(c.id === m.id ? { current: true } : {}),
  }));
  // "Season 1, Season 2…" for series; "Movie", "OVA"… for the rest.
  let seasonNo = 0;
  const seasons: Season[] = ordered.map(({ format, ...s }) => ({
    ...s,
    label: format === "TV" || format === "TV_SHORT" || format === "ONA" ? `Season ${++seasonNo}` : prettyEnum(format) || "Special",
  }));

  const side = (n: MediaCard, relation?: string): SideMedia => ({
    id: n.id,
    title: titleOf(n.title),
    cover: n.coverImage.large,
    banner: n.bannerImage,
    format: n.format,
    status: n.status,
    year: n.seasonYear,
    episodes: n.episodes,
    score: n.averageScore,
    relation: relation ? prettyEnum(relation) : null,
  });
  const related = m.relations.edges
    .filter((e) => e.node.type === "ANIME" && e.relationType !== "PREQUEL" && e.relationType !== "SEQUEL")
    .map((e) => side(e.node, e.relationType));
  const recommendations = m.recommendations.nodes
    .map((n) => n.mediaRecommendation)
    .filter((r): r is MediaCard => !!r)
    .slice(0, 10)
    .map((r) => side(r));

  if (providers.length === 0) {
    return (
      <div className="container page">
        <h1 className="page__title">{title}</h1>
        <p className="empty">No episodes are available on this site for this title yet.</p>
        <p>
          <Link href={`/anime/${m.id}`}>← Back to details</Link>
        </p>
      </div>
    );
  }

  // Episode lists travel as numbers (titles and stills come from `meta`), which keeps a
  // 1,000-episode show's page from being megabytes of repeated JSON.
  const wire = providers.map((p) => {
    const dubs = p.episodes.filter((e) => e.dub).map((e) => e.number);
    return {
      id: p.id,
      name: p.name,
      audio: p.audio,
      tags: p.tags,
      numbers: p.episodes.map((e) => e.number),
      ...(dubs.length ? { dubs } : {}),
    };
  });

  return (
    <WatchClient
      anime={{
        id: m.id,
        title,
        cover: m.coverImage.large,
        banner: m.bannerImage,
        format: m.format,
        episodes: m.episodes,
        season: m.season,
        seasonYear: m.seasonYear,
        nextAiring: m.nextAiringEpisode ?? null,
      }}
      related={related}
      recommendations={recommendations}
      providers={wire}
      meta={meta}
      art={art}
      seasons={seasons}
      initialAudio={sp.audio === "dub" ? "dub" : sp.audio === "sub" ? "sub" : null}
      initialEp={Number(sp.ep) || null}
      initialSource={sp.source ?? null}
    />
  );
}
