"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { QuickHit } from "@/lib/anilist";
import { isManga } from "@/lib/state";
import { getFavorites, getLists, type SavedAnime } from "@/lib/storage";
import { Icon } from "./Menu";

const href = (p: QuickHit) => (p.type === "MANGA" ? `/manga/${p.id}` : `/anime/${p.id}`);

/**
 * Opens something new to watch (or read, in manga mode), recommended from the titles you liked:
 * favourites count most, then high scores, then what you finished or are on now. A pick is
 * fetched (and its page prefetched) as the pointer reaches the button, so the click opens it
 * straight away; the next one is readied after each click.
 */
export default function PickForMe({ manga }: { manga: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const ready = useRef<Promise<QuickHit | null> | null>(null);

  function fetchPick(): Promise<QuickHit | null> {
    const lists = Object.values(getLists());
    const favs = Object.values(getFavorites()).filter((f) => f.on);
    const ofType = (a: SavedAnime) => isManga(a) === manga;

    const weight = new Map<number, number>();
    for (const f of favs) if (ofType(f)) weight.set(f.id, 4);
    for (const e of lists) {
      if (!ofType(e) || e.status === "DROPPED" || e.status === "PLANNING") continue;
      const w = e.score >= 80 ? 1 + e.score / 25 : e.score > 0 && e.score < 60 ? 0 : e.status === "COMPLETED" || e.status === "REPEATING" ? 1.5 : 1;
      if (w > 0) weight.set(e.id, Math.max(weight.get(e.id) ?? 0, w));
    }
    const seeds = [...weight].map(([id, w]) => ({ id, weight: w })).sort((a, b) => b.weight - a.weight).slice(0, 25);
    // Titles you've started, finished or dropped are skipped; ones you only plan to see are fair picks.
    const exclude = lists.filter((e) => e.status !== "PLANNING").map((e) => e.id);

    return fetch("/api/recommend", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: manga ? "MANGA" : "ANIME", seeds, exclude }),
    })
      .then((res) => res.json() as Promise<{ pick?: QuickHit | null }>)
      .then((d) => {
        if (d.pick) router.prefetch(href(d.pick));
        return d.pick ?? null;
      })
      .catch(() => null);
  }

  // A pick is got ready once the pointer reaches the button (AniList limits how often the site
  // may ask, so not on every page load), and thrown away when the mode changes.
  useEffect(() => {
    ready.current = null;
  }, [manga]);
  const prepare = () => {
    if (!ready.current) ready.current = fetchPick();
  };

  async function pick() {
    if (busy) return;
    setBusy(true);
    const p = (await (ready.current ?? fetchPick())) ?? (await fetchPick());
    ready.current = fetchPick(); // the next one
    setBusy(false);
    if (p) router.push(href(p));
  }

  const what = manga ? "a manga" : "an anime";
  return (
    <button
      type="button"
      className={`search__pick ${busy ? "is-busy" : ""}`}
      onClick={pick}
      onPointerEnter={prepare}
      onTouchStart={prepare}
      onFocus={prepare}
      aria-label={`Pick ${what} for me`}
      title={`Pick ${what} for me, based on what you liked`}
    >
      <Icon name="shuffle" size={16} />
    </button>
  );
}
