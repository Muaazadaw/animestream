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
