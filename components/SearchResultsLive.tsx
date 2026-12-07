"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Icon } from "./Menu";
import { browserSearch } from "@/lib/anilist-browser";
import {
  airedEpisodes,
  formatLabel,
  mediaHref,
  statusDot,
  titleOf,
  type MediaCard,
  type SearchParams,
} from "@/lib/anilist";

type Results = { media: MediaCard[]; hasNextPage: boolean };

// One search per query, kept for the session, so paging back and forth doesn't ask again.
const cache = new Map<string, { at: number; data: Results }>();
const KEEP_MS = 10 * 60_000;

/**
 * Search results fetched by this browser directly from AniList. Used when the server's shared
 * AniList proxy is rate-limited (30 requests a minute for the whole site), so a search still
 * finds its results instead of showing an error page. Same cards as the server-rendered grid.
 */
export default function SearchResultsLive({ params }: { params: SearchParams }) {
  const key = JSON.stringify(params);
  const [data, setData] = useState<Results | null>(() => {
    const hit = cache.get(key);
    return hit && Date.now() - hit.at < KEEP_MS ? hit.data : null;
  });
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < KEEP_MS) {
      setData(hit.data);
      return;
    }
    let cancelled = false;
    setFailed(false);
    setData(null);
    browserSearch(params)
      .then((results) => {
        if (cancelled) return;
        cache.set(key, { at: Date.now(), data: results });
        setData(results);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
    // `key` is the request; `params` is the same object every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt]);

  if (failed) {
    return (
      <div className="search-live search-live--failed">
        <p className="empty">
          Search couldn&apos;t reach AniList. It may be busy for a moment — your filters are still here.
        </p>
        <button className="btn btn--primary" onClick={() => setAttempt((n) => n + 1)}>
          Try again
        </button>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="latest__grid" aria-busy="true" aria-label="Searching">
        {Array.from({ length: 14 }, (_, i) => (
          <span key={i} className="pcard">
            <span className="pcard__img skel" />
            <span className="skel skel--line" style={{ width: "70%" }} />
          </span>
        ))}
      </div>
    );
  }

  if (!data.media.length) return <p className="empty">Nothing matched. Try fewer filters.</p>;

  const manga = params.type === "MANGA";
  return (
    <div className="latest__grid">
      {data.media.map((m) => {
        const eps = manga ? m.chapters : (m.episodes ?? airedEpisodes(m));
        return (
          <Link key={m.id} href={mediaHref(m)} className="pcard">
            <span className="pcard__img">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={m.coverImage.large ?? undefined} alt="" loading="lazy" decoding="async" />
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
      })}
    </div>
  );
}
