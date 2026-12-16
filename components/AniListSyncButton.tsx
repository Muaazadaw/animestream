"use client";

import { useEffect, useState } from "react";
import { hasAniListLink, lastPull, PULL_EVENT, syncAniListNow } from "@/lib/anilist-sync";
import { Icon } from "./Menu";

function ago(t: number) {
  if (!t) return "never";
  const s = (Date.now() - t) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

/** "Sync with AniList now" for the library, with when it last synced (it also syncs every 10 minutes). */
export default function AniListSyncButton() {
  const [linked, setLinked] = useState(false);
  const [last, setLast] = useState(0);
  const [state, setState] = useState<{ busy?: boolean; done?: boolean; note?: string; error?: boolean }>({});

  useEffect(() => {
    const update = () => (setLinked(hasAniListLink()), setLast(lastPull()));
    update();
    window.addEventListener(PULL_EVENT, update);
    const t = setInterval(update, 30_000);
    return () => (window.removeEventListener(PULL_EVENT, update), clearInterval(t));
  }, []);

  if (!linked) return null;

  async function sync() {
    setState({ busy: true });
    try {
      const r = await syncAniListNow();
      setState({ done: true, note: r ? `Synced ${r.total} entries${r.removed ? `, removed ${r.removed} deleted on AniList` : ""}.` : undefined });
      setTimeout(() => setState((s) => ({ ...s, done: false })), 1600);
    } catch (e) {
      setState({ note: (e as Error).message || "Couldn't reach AniList.", error: true });
    }
  }

  return (
    <div className="lsync">
      {/* Button to progress: it fills while syncing, completes and flashes a tick when done. */}
      <button className={`lsync__btn ${state.busy ? "is-busy" : state.done ? "is-done" : ""}`} onClick={sync} disabled={state.busy} aria-busy={!!state.busy}>
        <Icon name={state.done ? "check" : "rewatch"} size={15} />
        <span>{state.busy ? "Syncing…" : state.done ? "Synced" : "Sync with AniList"}</span>
        <em>{ago(last)}</em>
      </button>
      {state.note ? <p className={`lsync__note ${state.error ? "is-error" : ""}`}>{state.note}</p> : null}
    </div>
  );
}
