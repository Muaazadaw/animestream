"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { browserSeasonal } from "@/lib/anilist-browser";
import { airedEpisodes, formatLabel, plainText, statusDot, titleOf, type MediaCard } from "@/lib/anilist";

type SeasonPage = { pageInfo: { hasNextPage: boolean }; media: (MediaCard & { description: string | null })[] };

const cache = new Map<string, { at: number; data: SeasonPage }>();
const KEEP_MS = 10 * 60_000;

/**
 * A season fetched by this browser directly from AniList, for when the server's shared AniList
 * proxy is rate-limited (AniList allows it 30 requests a minute). Same cards and pager as the
 * server-rendered page, so Trending still works instead of showing an error.
 */
export default function TrendingLive({ season, year, page }: { season: string; year: number; page: number }) {
  const key = `${season}:${year}:${page}`;
  const [data, setData] = useState<SeasonPage | null>(() => {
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
    browserSeasonal(season, year, page)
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt]);

  const href = (p: { season?: string; year?: number; page?: number }) =>
    `/trending?season=${(p.season ?? season).toLowerCase()}&year=${p.year ?? year}${p.page && p.page > 1 ? `&page=${p.page}` : ""}`;

  if (failed) {
    return (
      <div className="trending-live trending-live--failed">
        <p className="empty">Trending didn&apos;t load. It may be busy for a moment.</p>
        <button className="btn btn--primary" onClick={() => setAttempt((n) => n + 1)}>
          Try again
        </button>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="tgrid" aria-busy="true" aria-label="Loading trending">
        {Array.from({ length: 12 }, (_, i) => (
          <span key={i} className="tcard">
            <span className="skel" style={{ width: 112, aspectRatio: "2 / 3", borderRadius: 8, flexShrink: 0 }} />
            <span className="tcard__body">
              <span className="skel skel--line" style={{ width: "80%" }} />
              <span className="skel skel--line" style={{ width: "55%" }} />
            </span>
          </span>
        ))}
      </div>
    );
  }

  if (!data.media.length) {
    return <p className="empty">Nothing listed for this season yet.</p>;
  }

  return (
    <>
      <div className="tgrid">
        {data.media.map((m) => {
          const aired = airedEpisodes(m);
          return (
            <Link key={m.id} href={`/anime/${m.id}`} className="tcard">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={m.coverImage.large ?? undefined} alt="" loading="lazy" decoding="async" />
              <span className="tcard__body">
                <span className="tcard__title">{titleOf(m.title)}</span>
                <span className="chips">
                  <i className={`dot ${statusDot(m.status)}`} />
                  {aired || m.episodes ? (
                    <span>{m.status === "RELEASING" && m.episodes ? `${aired}/${m.episodes}` : aired || m.episodes} eps</span>
                  ) : null}
                  {m.format ? <span>{formatLabel(m)}</span> : null}
                  {m.seasonYear ? <span>{m.seasonYear}</span> : null}
                  {m.averageScore ? <span>★ {(m.averageScore / 10).toFixed(1)}</span> : null}
                </span>
                <span className="tcard__desc">{plainText(m.description)}</span>
              </span>
            </Link>
          );
        })}
      </div>

      {page > 1 || data.pageInfo.hasNextPage ? (
        <div className="pager">
          {page > 1 ? (
            <Link className="btn btn--sm" href={href({ page: page - 1 })}>
              ← Prev
            </Link>
          ) : null}
          <span>Page {page}</span>
          {data.pageInfo.hasNextPage ? (
            <Link className="btn btn--sm" href={href({ page: page + 1 })}>
              Next →
            </Link>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
