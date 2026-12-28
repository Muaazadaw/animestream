"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import CardSkeletons from "./CardSkeletons";
import Cover from "./Cover";
import { CardListButton } from "./ListStatusButton";
import { airedEpisodes, formatLabel, mediaHref, prettyEnum, statusDot, titleOf, type MediaCard, type SearchParams } from "@/lib/anilist";
import { browserSearch } from "@/lib/anilist-browser";
import type { ExternalHit } from "@/lib/manga/external";
import { mergeRanked } from "@/lib/search-merge";

type More = { media: MediaCard[]; hits: ExternalHit[]; hasNext: boolean; anilistDone?: boolean; ext?: boolean };

/**
 * The rest of a search, loaded as you scroll: when the end of the grid comes near, the next page is
 * fetched (/api/search/more) and its cards are added below. Replaces the page numbers.
 */
export default function SearchMore({
  query,
  params,
  shownIds,
  shownKeys = [],
  manga,
  start = 2,
  hasMore,
  extStart = 0,
  sort,
  shown,
}: {
  query: string;
  /** The first page's AniList request, asked of AniList from this browser when the server is busy. */
  params: SearchParams;
  /** The AniList titles already shown above, so a page that shifted (popularity moves) doesn't repeat them. */
  shownIds: number[];
  /** The other sources' titles already shown above, likewise. */
  shownKeys?: string[];
  manga: boolean;
  start?: number;
  hasMore: boolean;
  /** The first page of other sources' titles to load, when AniList's results are already all shown (0: AniList first). */
  extStart?: number;
  /** The search's sort, which says where rated titles from other sources fall among AniList's. */
  sort: string;
  /** Cards already on the page above. */
  shown: number;
}) {
  const [pages, setPages] = useState<More[]>([]);
  const [next, setNext] = useState(start);
  // Which page of other sources' titles comes next; 0 while AniList still has pages.
  const [ext, setExt] = useState(extStart);
  const [more, setMore] = useState(hasMore);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const sentinel = useRef<HTMLSpanElement>(null);
  const seen = useRef(new Set([...shownIds.map((id) => `a${id}`), ...shownKeys]));
  // A page still loading when the search changes (this unmounts) is cancelled.
  const abort = useRef<AbortController>(undefined);
  useEffect(() => {
    const c = (abort.current = new AbortController());
    return () => c.abort();
  }, []);
  // Pages in a row that added (almost) nothing new: after a few, stop loading by itself so a thin result set
  // can't keep fetching page after page on its own; a button takes over.
  const thin = useRef(0);
  const [stalled, setStalled] = useState(false);

  const load = useCallback(async () => {
    if (loading || !more) return;
    setLoading(true);
    setBusy(false);
    try {
      const res = await fetch(`/api/search/more?${query}&${ext ? `ext=${ext}` : `page=${next}`}`, { headers: { Accept: "application/json" }, signal: abort.current?.signal });
      let data: More;
      if (res.ok) data = (await res.json()) as More;
      else if (res.status === 503 && !ext) {
        // The server's AniList allowance is used up: this browser asks AniList itself (its own allowance).
        const page = await browserSearch({ ...params, page: next });
        data = { media: page.media, hits: [], hasNext: page.hasNextPage || manga, anilistDone: !page.hasNextPage };
        // (Manga: the server says with ?ext=1 whether other sources' titles follow.)
      } else throw new Error(String(res.status));
      // A title already shown (by an earlier page) isn't repeated.
      const media = data.media.filter((m) => !seen.current.has(`a${m.id}`) && !!seen.current.add(`a${m.id}`));
      const hits = data.hits.filter((h) => !seen.current.has(`a${h.anilistId}`) && !seen.current.has(h.key) && !!seen.current.add(h.key));
      thin.current = media.length + hits.length < 6 ? thin.current + 1 : 0;
      if (thin.current >= 3) setStalled(true);
      setPages((p) => [...p, { media, hits, hasNext: data.hasNext }]);
      if (ext) setExt(ext + 1);
      else if (data.anilistDone) setExt(1);
      else setNext(next + 1);
      setMore(data.hasNext);
    } catch {
      if (abort.current?.signal.aborted) return;
      // AniList busy: try again in a moment (the next scroll or this timer).
      setBusy(true);
      setTimeout(() => setBusy(false), 4000);
    } finally {
      setLoading(false);
    }
  }, [loading, more, next, ext, query, params, manga]);

  useEffect(() => {
    const el = sentinel.current;
    if (!el || !more || busy || stalled) return;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && void load(), { rootMargin: "900px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [load, more, busy, stalled]);

  const total = pages.reduce((n, p) => n + p.media.length + p.hits.length, shown);
  return (
    <>
      {pages.length ? (
        <>
          {pages.flatMap((p) =>
            mergeRanked(p.media, p.hits, sort).map((item) => {
              if (item.x) {
                const h = item.x;
                return (
                  <Link key={h.key} href={`/manga/${h.key}`} className="pcard">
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
              const m = item.a;
              const eps = manga ? m.chapters : (m.episodes ?? airedEpisodes(m));
              return (
                <Link key={`a${m.id}`} href={mediaHref(m)} className="pcard">
                  <span className="pcard__img">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={m.coverImage.large ?? undefined} alt="" loading="lazy" decoding="async" />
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
            }),
          )}
        </>
      ) : null}
      {more ? (
        stalled || busy ? (
          <div className="search-more__end" aria-live="polite">
            {stalled ? (
              <button className="btn btn--sm" onClick={() => (setStalled(false), (thin.current = 0), void load())}>
                Load more
              </button>
            ) : (
              <button className="btn btn--sm" onClick={() => (setBusy(false), void load())}>
                A little busy, tap to try again
              </button>
            )}
          </div>
        ) : (
          // Placeholder cards where the next page will appear; the first one coming near starts loading it.
          <CardSkeletons after={total} sentinel={sentinel} />
        )
      ) : pages.length && total ? (
        <p className="search-more__done muted">That&apos;s everything.</p>
      ) : total ? null : (
        <p className="empty search-page__none">Nothing matched. Try fewer filters.</p>
      )}
    </>
  );
}
