"use client";

import Link from "next/link";
import { CardListButton } from "./ListStatusButton";
import SearchMore from "./SearchMore";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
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
export default function SearchResultsLive({ params, query, sort, manga: isManga }: { params: SearchParams; query: string; sort: string; manga: boolean }) {
  const key = JSON.stringify(params);
  const [data, setData] = useState<Results | null>(() => {
    const hit = cache.get(key);
    return hit && Date.now() - hit.at < KEEP_MS ? hit.data : null;
  });
  const router = useRouter();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // Automatic re-asks of the server (see below) after this browser couldn't reach AniList either.
  const [rounds, setRounds] = useState(0);

  useEffect(() => {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < KEEP_MS) {
      setData(hit.data);
      return;
    }
    let cancelled = false;
    setFailed(false);
    setData(null);
    // A busy AniList usually answers on a second try; a visitor whose own connection can't reach it gets
    // the server asked again further down.
    const ask = (triesLeft: number): Promise<Results> =>
      browserSearch(params).catch((e) => (triesLeft > 0 ? new Promise<Results>((r) => setTimeout(r, 1500)).then(() => ask(triesLeft - 1)) : Promise.reject(e)));
    ask(1)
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

  // This browser couldn't get through either. The server's own request to AniList keeps going in the
  // background and fills its cache, so asking the server again a few times usually finds the answer.
  useEffect(() => {
    if (!failed || rounds >= 6) return;
    const t = setTimeout(() => {
      setRounds((n) => n + 1);
      router.refresh();
    }, 3000 + rounds * 1000);
    return () => clearTimeout(t);
  }, [failed, rounds, router]);

  if (failed) {
    const trying = rounds < 6;
    return (
      <div className="search-live search-live--failed">
        <p className="empty">
          {trying ? "AniList is a little busy — trying again…" : "AniList is a little busy right now. Your filters are still here."}
        </p>
        {trying ? <div className="spinner" /> : null}
        <button
          className="btn btn--primary"
          onClick={() => {
            setRounds(0);
            setAttempt((n) => n + 1);
          }}
        >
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
      {/* The same endless scroll as the server-rendered grid, so this fallback doesn't stop at page one. */}
      <SearchMore
        key={query}
        query={query}
        params={params}
        shownIds={data.media.map((m) => m.id)}
        manga={isManga}
        hasMore={data.hasNextPage}
        sort={sort}
        shown={data.media.length}
      />
    </div>
  );
}
