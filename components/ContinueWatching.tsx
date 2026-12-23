"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { continueFrom, getHistory, removeHistory, STORAGE_EVENT, type HistoryEntry } from "@/lib/storage";
import { usePrefs } from "@/lib/use-prefs";
import Row from "./Row";

export function useHistory() {
  const [items, setItems] = useState<HistoryEntry[]>([]);
  useEffect(() => {
    const sync = () => setItems(getHistory());
    sync();
    window.addEventListener(STORAGE_EVENT, sync);
    return () => window.removeEventListener(STORAGE_EVENT, sync);
  }, []);
  return items;
}

/** What there is to go on with: each show's episode as it was left, or its next one. Finished shows aren't in it. */
export function useContinue() {
  const history = useHistory();
  return useMemo(() => history.map((h) => continueFrom(h)).filter((h): h is HistoryEntry => !!h), [history]);
}

// AniList banners for shows watched before banners were saved with progress, looked up once
// and remembered in this browser.
const BANNERS_KEY = "as:banners";

function savedBanners(): Record<string, string | null> {
  try {
    return JSON.parse(localStorage.getItem(BANNERS_KEY) ?? "{}");
  } catch {
    return {};
  }
}

export function useBanners(items: HistoryEntry[]) {
  const [banners, setBanners] = useState<Record<string, string | null>>({});
  const missing = items
    .filter((h) => h.banner === undefined && typeof h.id === "number")
    .map((h) => h.id as number)
    .slice(0, 50);
  const key = missing.join(",");
  useEffect(() => {
    const known = savedBanners();
    setBanners(known);
    const ask = missing.filter((id) => !(id in known));
    if (!ask.length) return;
    let live = true;
    fetch("/api/anime-info", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: ask }) })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { media?: Record<string, { bannerImage?: string | null }> } | null) => {
        if (!d?.media) return;
        const next = { ...savedBanners() };
        for (const id of ask) next[id] = d.media[id]?.bannerImage ?? null;
        try {
          localStorage.setItem(BANNERS_KEY, JSON.stringify(next));
        } catch {
          /* storage unavailable */
        }
        if (live) setBanners(next);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return banners;
}

function clock(s: number) {
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
}

export function HistoryCard({ h, banner }: { h: HistoryEntry; banner?: string | null }) {
  const pct = h.duration ? Math.min(100, (h.time / h.duration) * 100) : 0;
  return (
    <div className="card card--wide cw">
      <div className="cw__frame">
        <Link href={`/watch/${h.id}?ep=${h.episode}`} className="card__img card__img--wide" aria-label={`Continue ${h.title}, episode ${h.episode}`} prefetch={false}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {/* The wide AniList banner fits the card; the cover only when the show has none. */}
          <img src={h.banner ?? banner ?? h.cover ?? undefined} alt="" loading="lazy" />
          <span className="cw__play" aria-hidden>
            <svg viewBox="0 0 24 24" width="26" height="26" fill="currentColor">
              <path d="M8 5.5v13l10.5-6.5z" />
            </svg>
          </span>
          <span className="cw__pill cw__pill--ep">
            EP {h.episode}
            {h.episodes ? ` / ${h.episodes}` : ""}
          </span>
          {h.duration ? (
            <span className="cw__pill cw__pill--time">
              {clock(h.time)} / {clock(h.duration)}
            </span>
          ) : null}
          <span className="cw__bar">
            <span style={{ width: `${pct}%` }} />
          </span>
        </Link>
        <button className="cw__x" onClick={() => removeHistory(h.id)} aria-label={`Remove ${h.title} from Continue Watching`} title="Remove">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </button>
      </div>
      <div className="card__title">{h.title}</div>
      <div className="card__meta">
        {h.isNext ? "Up next · " : ""}Episode {h.episode}
      </div>
    </div>
  );
}

export default function ContinueWatching() {
  const items = useContinue();
  const banners = useBanners(items);
  const show = usePrefs()?.homeHistory ?? true;
  if (items.length === 0 || !show) return null;
  return (
    <Row title="Continue Watching" href="/history">
      {items.slice(0, 15).map((h) => (
        <HistoryCard key={h.id} h={h} banner={banners[h.id]} />
      ))}
    </Row>
  );
}
