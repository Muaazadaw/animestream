"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import WatchShell from "@/components/WatchShell";
import { getPlayerKind } from "@/lib/player-choice";
import { loadWatchData, loadWatchServers } from "@/lib/watch-client";
import type { WatchData, WireProvider } from "@/lib/watch-data";
import WatchClient from "./WatchClient";
import type { Audio } from "@/lib/storage";

type Props = {
  id: number;
  initialEp: number | null;
  initialSource: string | null;
  initialAudio: Audio | null;
  /** The show's title and art when the server knew them in time, for the loading screen. */
  shell?: { title: string; backdrop: string | null; logo: string | null } | null;
};

/** How many times a busy server is retried before the page offers a button. */
const TRIES = 4;

/** Add servers that answered later to what the page already shows, keeping the provider order. */
function mergeProviders(a: WatchData, providers: WireProvider[]): WatchData {
  const byId = new Map(a.providers.map((p) => [p.id, p]));
  for (const p of providers) {
    const old = byId.get(p.id);
    if (!old || p.numbers.length >= old.numbers.length) byId.set(p.id, p);
  }
  const order = new Map(providers.map((p, i) => [p.id, i]));
  const fallback = new Map(a.providers.map((p, i) => [p.id, i]));
  const merged = [...byId.values()].sort(
    (x, y) => (order.get(x.id) ?? fallback.get(x.id) ?? 999) - (order.get(y.id) ?? fallback.get(y.id) ?? 999),
  );
  return { ...a, providers: merged, partial: false };
}

/**
 * The browser half of the watch page: paint the page's shape at once, then hand over to the
 * player when /api/watch/<id> answers (usually already warm from the show's detail page).
 */
export default function WatchGate({ id, initialEp, initialSource, initialAudio, shell }: Props) {
  const [data, setData] = useState<WatchData | null>(null);
  const [state, setState] = useState<"loading" | "slow" | "busy" | "missing">("loading");
  const [attempt, setAttempt] = useState(0);

  // The player's script (hls.js / Plyr) is the page's biggest download. Start it while
  // the shell is on screen and the servers are being asked, so it's usually already here when the
  // stream arrives — instead of making the viewer wait for it at that moment.
  useEffect(() => {
    const t = setTimeout(() => {
      const kind = getPlayerKind();
      if (kind === "strmcx") void import("@/components/EmbedPlayer");
      else void import("@/components/Player");
    }, 700);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    let alive = true;
    let followUp: ReturnType<typeof setTimeout> | undefined;
    setState("loading");

    (async () => {
      for (let i = 0; i < TRIES; i++) {
        // The first call joins the request the detail page may already have started (lib/watch-client),
        // so arriving from a show's page usually answers without a round trip of its own.
        const result = await loadWatchData(id, i > 0);
        if (!alive) return;
        if (result.ok) {
          // No server yet isn't "no episodes" while some are still being asked: ask again, and after the
          // last try offer the button instead of claiming there is nothing to play.
          if (result.data.providers.length === 0 && (i === 0 || result.data.partial)) {
            if (i >= 1) setState("slow");
            if (i < TRIES - 1) await new Promise((resolve) => setTimeout(resolve, 1200));
            continue;
          }
          setData(result.data);
          // Some servers (or the episode names and stills) were still on their way: add them without touching playback.
          if (result.data.partial) {
            const bare = !Object.keys(result.data.meta).length;
            followUp = setTimeout(async () => {
              const more = await loadWatchServers(id, bare);
              if (!alive) return;
              // Asked once: after this nothing more is coming, so `partial` is over either way.
              setData((cur) => (cur ? { ...mergeProviders(cur, more.ok ? more.providers : []), meta: (more.ok && more.meta) || cur.meta } : cur));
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
        moreComing={data.partial}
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
        <p className="empty">Mayoi doesn’t have this title, or the link is wrong.</p>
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
        <p className="empty">The servers are busy right now. Give it another go in a moment.</p>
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
      title={shell?.title}
      art={shell}
      episode={initialEp}
      message={state === "slow" ? "Still finding a server…" : "Loading episode…"}
    />
  );
}
