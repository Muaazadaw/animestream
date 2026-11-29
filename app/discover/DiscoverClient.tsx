"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Icon } from "@/components/Menu";
import type { DiscoverDeck } from "@/lib/discover";
import { likedSeeds } from "@/lib/liked";
import { getLists, setListStatus, STORAGE_EVENT } from "@/lib/storage";

type Mode = "foryou" | "mood";

/**
 * A deck of anime: the current one big (wide art and title logo), the next few as tall covers
 * beside it. Clicking a cover or using the arrows moves along; "For You" deals from what you
 * liked, "Surprise me" deals a random mood.
 */
export default function DiscoverClient() {
  const [deck, setDeck] = useState<DiscoverDeck | null>(null);
  const [mode, setMode] = useState<Mode>("foryou");
  const [busy, setBusy] = useState(true);
  const [failed, setFailed] = useState(false);
  const [i, setI] = useState(0);
  const [listed, setListed] = useState<Set<number>>(new Set());

  const deal = useCallback(async (next: Mode) => {
    setMode(next);
    setBusy(true);
    setFailed(false);
    const { seeds, exclude } = likedSeeds(false);
    const res = await fetch("/api/discover", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: next, seeds, exclude }),
    }).catch(() => null);
    const d = res?.ok
      ? ((await res.json().catch(() => null)) as DiscoverDeck | null)
      : null;
    if (d?.items.length) {
      setDeck(d);
      setI(0);
      // Nothing liked yet: "For You" came back as a mood.
      if (d.mood) setMode("mood");
    } else setFailed(true);
    setBusy(false);
  }, []);

  useEffect(() => {
    void deal("foryou");
  }, [deal]);

  useEffect(() => {
    const sync = () => setListed(new Set(Object.keys(getLists()).map(Number)));
    sync();
    window.addEventListener(STORAGE_EVENT, sync);
    return () => window.removeEventListener(STORAGE_EVENT, sync);
  }, []);

  const items = deck?.items ?? [];
  const count = items.length;
  const go = useCallback(
    (n: number) => count && setI(((n % count) + count) % count),
    [count],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
      if (e.key === "ArrowRight") go(i + 1);
      if (e.key === "ArrowLeft") go(i - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, i]);

  const cur = items[i];
  // The current card, then the rest in order (wrapping round), so the deck reads left to right.
  const order = items.map((_, k) => (i + k) % count);
  const inList = cur ? listed.has(cur.id) : false;

  return (
    <div
      className="discover"
      style={
        cur?.color
          ? ({ "--glow": cur.color } as React.CSSProperties)
          : undefined
      }
    >
      <div className="discover__head">
        <div>
          <h1>Discover</h1>
          <p className="muted">
            {deck ? (
              deck.mood ? (
                <>
                  <strong>{deck.label}</strong> · {deck.sub}
                </>
              ) : (
                deck.sub
              )
            ) : (
              "Dealing a hand…"
            )}
          </p>
        </div>
        <div className="discover__modes">
          <button
            className={`btn btn--sm ${mode === "foryou" ? "is-on" : ""}`}
            onClick={() => deal("foryou")}
            disabled={busy}
          >
            <Icon name="sparkle" size={15} /> For You
          </button>
          <button
            className={`btn btn--sm ${mode === "mood" ? "is-on" : ""}`}
            onClick={() => deal("mood")}
            disabled={busy}
          >
            <Icon name="shuffle" size={15} /> Surprise me
          </button>
        </div>
      </div>

      {failed && !deck ? (
        <p className="empty">
          Couldn&apos;t load Discover right now. Try again in a moment.
        </p>
      ) : (
        <div className={`discover__deck ${busy ? "is-busy" : ""}`}>
          {cur
            ? order.slice(0, 5).map((k, n) => {
                const it = items[k];
                return n === 0 ? (
                  <Link
                    key={it.id}
                    href={`/anime/${it.id}`}
                    className="discover__main"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {it.banner ? (
                      <img className="discover__art" src={it.banner} alt="" />
                    ) : null}
                    <span className="discover__shade" />
                    {it.logo ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        className="discover__logo"
                        src={it.logo}
                        alt={it.title}
                      />
                    ) : null}
                  </Link>
                ) : (
                  <button
                    key={it.id}
                    className="discover__next"
                    onClick={() => setI(k)}
                    aria-label={`Show ${it.title}`}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {it.cover ? (
                      <img src={it.cover} alt="" loading="lazy" />
                    ) : null}
                  </button>
                );
              })
            : Array.from({ length: 3 }, (_, n) => (
                <span
                  key={n}
                  className={
                    n
                      ? "discover__next is-skeleton"
                      : "discover__main is-skeleton"
                  }
                />
              ))}
        </div>
      )}

      {cur ? (
        <div className="discover__info">
          <div className="discover__title">
            <h2>{cur.title}</h2>
            <span className="discover__meta">
              {[cur.format?.replace("_", " "), cur.year, ...cur.genres]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </div>
          <p className="discover__desc">{cur.description}</p>
          <div className="hero__actions">
            <Link href={`/watch/${cur.id}`} className="hbtn hbtn--white">
              <Icon name="play" size={15} /> Watch Now
            </Link>
            <Link href={`/anime/${cur.id}`} className="hbtn">
              <Icon name="info" size={16} /> Details
            </Link>
            <button
              className={`hbtn hbtn--icon ${inList ? "is-on" : ""}`}
              aria-label={inList ? "Remove from My List" : "Add to My List"}
              title={inList ? "In My List" : "Add to My List"}
              onClick={() =>
                setListStatus(
                  {
                    id: cur.id,
                    title: cur.title,
                    cover: cur.cover,
                    format: cur.format,
                  },
                  inList ? null : "PLANNING",
                )
              }
            >
              <Icon name={inList ? "check" : "plus"} size={16} />
            </button>
            <span className="discover__count muted">
              <button
                className="icon-btn icon-btn--ghost"
                onClick={() => go(i - 1)}
                aria-label="Previous"
              >
                <Icon name="prev" size={16} />
              </button>
              {i + 1} / {count}
              <button
                className="icon-btn icon-btn--ghost"
                onClick={() => go(i + 1)}
                aria-label="Next"
              >
                <Icon name="next" size={16} />
              </button>
            </span>
          </div>
        </div>
      ) : null}
    </div>
  );
}
