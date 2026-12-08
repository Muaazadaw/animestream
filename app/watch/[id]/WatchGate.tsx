"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import WatchShell from "@/components/WatchShell";
import { loadWatchData, peekWatchData } from "@/lib/watch-client";
import type { WatchData } from "@/lib/watch-data";
import WatchClient from "./WatchClient";
import type { Audio } from "@/lib/storage";

type Props = {
  id: number;
  initialEp: number | null;
  initialSource: string | null;
  initialAudio: Audio | null;
};

/** How many times a busy server is retried before the page offers a button. */
const TRIES = 4;

/** Add servers that answered later to what the page already shows, keeping the provider order. */
function mergeWatch(a: WatchData, b: WatchData): WatchData {
  const byId = new Map(a.providers.map((p) => [p.id, p]));
  for (const p of b.providers) {
    const old = byId.get(p.id);
    if (!old || p.numbers.length >= old.numbers.length) byId.set(p.id, p);
  }
  const order = new Map(b.providers.map((p, i) => [p.id, i]));
  const fallback = new Map(a.providers.map((p, i) => [p.id, i]));
  const providers = [...byId.values()].sort(
    (x, y) => (order.get(x.id) ?? fallback.get(x.id) ?? 999) - (order.get(y.id) ?? fallback.get(y.id) ?? 999),
  );
  const moreMeta = Object.keys(b.meta).length >= Object.keys(a.meta).length;
  return {
    ...a,
    providers,
    partial: b.partial,
    meta: moreMeta ? b.meta : a.meta,
    art: b.art.logo || b.art.backdrop ? b.art : a.art,
    seasons: b.seasons.length >= a.seasons.length ? b.seasons : a.seasons,
  };
}

/**
 * The browser half of the watch page: paint the page's shape at once, then hand over to the
 * player when /api/watch/<id> answers (usually already warm from the show's detail page).
 */
export default function WatchGate({ id, initialEp, initialSource, initialAudio }: Props) {
  const [data, setData] = useState<WatchData | null>(null);
  const [state, setState] = useState<"loading" | "slow" | "busy" | "missing">("loading");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    let followUp: ReturnType<typeof setTimeout> | undefined;
    const warm = peekWatchData(id);
    if (warm) {
      setData(warm);
      return;
    }
    setData(null);
    setState("loading");

    (async () => {
      for (let i = 0; i < TRIES; i++) {
        const result = await loadWatchData(id, i > 0);
        if (!alive) return;
        if (result.ok) {
          // A slow source may still be filling in: give it one more moment before saying
          // there is nothing to play.
          if (result.data.providers.length === 0 && i === 0) {
            setState(i >= 1 ? "slow" : "loading");
            await new Promise((resolve) => setTimeout(resolve, 1200));
            continue;
          }
          setData(result.data);
          // Some servers were still answering: add them without touching playback.
          if (result.data.partial) {
            followUp = setTimeout(async () => {
              const more = await loadWatchData(id, true);
              if (!alive || !more.ok) return;
              setData((cur) => (cur ? mergeWatch(cur, more.data) : more.data));
            }, 3200);
          }
          return;
        }
        if (result.missing) {
          setState("missing");
          return;
        }
        // Keep the page's shape while retrying; say so after the second try.
        if (i >= 1) setState("slow");
        if (i < TRIES - 1) await new Promise((resolve) => setTimeout(resolve, 1200 + i * 900));
      }
      if (alive) setState("busy");
    })();

    return () => {
      alive = false;
      if (followUp) clearTimeout(followUp);
    };
  }, [id, attempt]);

  if (data) {
    if (data.providers.length === 0) {
      return (
        <div className="container page">
          <h1 className="page__title">{data.anime.title}</h1>
          <p className="empty">No episodes are available on this site for this title yet.</p>
          <p>
            <Link href={`/anime/${data.anime.id}`}>← Back to details</Link>
          </p>
        </div>
      );
    }
    return (
      <WatchClient
        anime={data.anime}
        related={data.related}
        recommendations={data.recommendations}
        providers={data.providers}
        meta={data.meta}
        art={data.art}
        seasons={data.seasons}
        initialAudio={initialAudio}
        initialEp={initialEp}
        initialSource={initialSource}
      />
    );
  }

  if (state === "missing") {
    return (
      <div className="container page">
        <h1 className="page__title">Not found</h1>
        <p className="empty">This title isn’t on AniList, or the id is wrong.</p>
        <p>
          <Link href="/">← Back to home</Link>
        </p>
      </div>
    );
  }

  if (state === "busy") {
    return (
      <div className="container page center">
        <h1 className="page__title">Still finding the episode…</h1>
        <p className="empty">AniList or the servers are busy right now. Give it another go in a moment.</p>
        <button className="btn btn--primary" onClick={() => setAttempt((n) => n + 1)}>
          Try again
        </button>
      </div>
    );
  }

  // First paint: the player box and the episode list's shape, with the title filled in by the
  // browser as soon as the answer lands (often under a second).
  return (
    <WatchShell
      episode={initialEp}
      message={state === "slow" ? "Still finding a server…" : "Loading episode…"}
    />
  );
}
