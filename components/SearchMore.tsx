"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import Cover from "./Cover";
import { Icon } from "./Menu";
import { airedEpisodes, formatLabel, mediaHref, prettyEnum, statusDot, titleOf, type MediaCard } from "@/lib/anilist";
import type { ExternalHit } from "@/lib/manga/external";

type More = { media: MediaCard[]; hits: ExternalHit[]; hasNext: boolean; anilistDone?: boolean; ext?: boolean };

/**
 * The rest of a search, loaded as you scroll: when the end of the grid comes near, the next page is
 * fetched (/api/search/more) and its cards are added below. Replaces the page numbers.
 */
export default function SearchMore({
  query,
  manga,
  start = 2,
  hasMore,
  extStart = 0,
}: {
  query: string;
  manga: boolean;
  start?: number;
  hasMore: boolean;
  /** The first page of other sources' titles to load, when AniList's results are already all shown (0: AniList first). */
  extStart?: number;
}) {
  const [pages, setPages] = useState<More[]>([]);
  const [next, setNext] = useState(start);
  // Which page of other sources' titles comes next; 0 while AniList still has pages.
  const [ext, setExt] = useState(extStart);
  const [more, setMore] = useState(hasMore);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const sentinel = useRef<HTMLDivElement>(null);
  const seen = useRef(new Set<string>());
  // Pages in a row that added (almost) nothing new: after a few, stop loading by itself so a thin result set
  // can't keep fetching page after page on its own; a button takes over.
  const thin = useRef(0);
  const [stalled, setStalled] = useState(false);

  const load = useCallback(async () => {
    if (loading || !more) return;
    setLoading(true);
    setBusy(false);
    try {
      const res = await fetch(`/api/search/more?${query}&${ext ? `ext=${ext}` : `page=${next}`}`, { headers: { Accept: "application/json" } });
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as More;
      // A title already shown (by an earlier page) isn't repeated.
      const media = data.media.filter((m) => !seen.current.has(`a${m.id}`) && !!seen.current.add(`a${m.id}`));
      const hits = data.hits.filter((h) => !seen.current.has(h.key) && !!seen.current.add(h.key));
      thin.current = media.length + hits.length < 6 ? thin.current + 1 : 0;
      if (thin.current >= 3) setStalled(true);
      setPages((p) => [...p, { media, hits, hasNext: data.hasNext }]);
      if (ext) setExt(ext + 1);
      else if (data.anilistDone) setExt(1);
      else setNext(next + 1);
      setMore(data.hasNext);
    } catch {
      // AniList busy: try again in a moment (the next scroll or this timer).
      setBusy(true);
      setTimeout(() => setBusy(false), 4000);
    } finally {
      setLoading(false);
    }
  }, [loading, more, next, ext, query]);

  useEffect(() => {
    const el = sentinel.current;
    if (!el || !more || busy || stalled) return;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && void load(), { rootMargin: "900px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [load, more, busy, stalled]);

  return (
    <>
      {pages.length ? (
        <>
          {pages.flatMap((p) => [
            ...p.media.map((m) => {
              const eps = manga ? m.chapters : (m.episodes ?? airedEpisodes(m));
              return (
                <Link key={`a${m.id}`} href={mediaHref(m)} className="pcard">
                  <span className="pcard__img">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={m.coverImage.large ?? undefined} alt="" loading="lazy" />
                    {m.averageScore ? <span className="pcard__score">★ {(m.averageScore / 10).toFixed(1)}</span> : null}
                  </span>
                  <span className="chips">
                    {eps ? (
                      <span>
                        {manga ? "" : <Icon name="cc" size={11} />} {eps}
                        {manga ? " ch" : ""}
                      </span>
                    ) : null}
                    {m.format ? <span>{formatLabel(m)}</span> : null}
                    {m.seasonYear ? <span>{m.seasonYear}</span> : null}
                  </span>
                  <span className="pcard__title">
                    <i className={`dot ${statusDot(m.status)}`} />
                    {titleOf(m.title)}
                  </span>
                </Link>
              );
            }),
            ...p.hits.map((h) => (
              <Link key={h.key} href={`/manga/${h.key}`} className="pcard">
                <span className="pcard__img">
                  <Cover src={h.cover} title={h.title} />
                  {h.score ? <span className="pcard__score">★ {(h.score / 10).toFixed(1)}</span> : null}
                </span>
                <span className="chips">
                  <span>{h.format === "NOVEL" ? "Novel" : prettyEnum(h.format)}</span>
                  {h.year ? <span>{h.year}</span> : null}
                </span>
                <span className="pcard__title">{h.title}</span>
              </Link>
            )),
          ])}
        </>
      ) : null}
      {more ? (
        <div ref={sentinel} className="search-more__end" aria-live="polite">
          {stalled ? (
            <button className="btn btn--sm" onClick={() => (setStalled(false), (thin.current = 0), void load())}>
              Load more
            </button>
          ) : busy ? (
            <button className="btn btn--sm" onClick={() => (setBusy(false), void load())}>
              AniList is a little busy — tap to try again
            </button>
          ) : (
            <div className="spinner" />
          )}
        </div>
      ) : pages.length ? (
        <p className="search-more__done muted">That&apos;s everything.</p>
      ) : null}
    </>
  );
}
