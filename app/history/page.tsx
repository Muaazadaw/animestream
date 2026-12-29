"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { AnimeInfoResponse } from "@/app/api/anime-info/route";
import { useBanners, useHistory } from "@/components/ContinueWatching";
import Menu, { Icon, MenuItem } from "@/components/Menu";
import { HoldButton } from "@/components/Motion";
import { fetchAnimeInfo } from "@/lib/notifications";
import { clearHistory, removeHistory, setPrefs, type HistoryEntry } from "@/lib/storage";
import { usePrefs } from "@/lib/use-prefs";

type Sort = "watched" | "title" | "progress" | "aired";
const SORTS: { id: Sort; label: string }[] = [
  { id: "watched", label: "Last watched" },
  { id: "title", label: "A–Z" },
  { id: "progress", label: "Progress" },
  { id: "aired", label: "Air date" },
];

/** How far into the whole show: episodes done plus the current one's position. */
function progress(h: HistoryEntry) {
  const ep = h.duration ? Math.min(1, h.time / h.duration) : 0;
  return h.episodes ? (h.episode - 1 + ep) / h.episodes : ep;
}

const dayKey = (t: number) => (t ? new Date(t).toDateString() : "earlier");
// Entries saved without a time (none should be, but synced data can be old) go under "Earlier".
const dayLabel = (t: number) =>
  t ? new Date(t).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" }) : "Earlier";

function ago(sec: number) {
  const d = Math.floor((Date.now() / 1000 - sec) / 86400);
  return d >= 1 ? `${d}d` : `${Math.max(1, Math.floor((Date.now() / 1000 - sec) / 3600))}h`;
}

function HistoryTile({ h, banner, fresh }: { h: HistoryEntry; banner?: string | null; fresh?: { episode: number; airingAt: number } }) {
  const pct = h.duration ? Math.min(100, (h.time / h.duration) * 100) : 0;
  return (
    <div className="htile">
      <Link href={`/watch/${h.id}?ep=${h.episode}`} className="htile__link" prefetch={false} aria-label={`Continue ${h.title}, episode ${h.episode}`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={h.banner ?? banner ?? h.cover ?? undefined} alt="" loading="lazy" />
        {fresh ? (
          <span className="htile__new" title={`Episode ${fresh.episode} is out`}>
            Ep {fresh.episode} <span>{ago(fresh.airingAt)}</span>
          </span>
        ) : null}
        <span className="htile__body">
          <span className="htile__title">{h.title}</span>
          <span className="htile__foot">
            <Icon name="play" size={12} />
            <span className="htile__ep">
              EP {h.episode}
              {h.episodes ? `/${h.episodes}` : ""}
            </span>
            <span className="htile__bar">
              <span style={{ width: `${pct}%` }} />
            </span>
            {h.duration ? <span className="htile__len">{Math.round(h.duration / 60)}m</span> : null}
          </span>
        </span>
      </Link>
      <button className="cw__x" onClick={() => removeHistory(h.id)} aria-label={`Remove ${h.title} from history`} title="Remove">
        <Icon name="close" size={14} />
      </button>
    </div>
  );
}

export default function HistoryPage() {
  const history = useHistory();
  const banners = useBanners(history);
  const paused = usePrefs()?.pauseHistory ?? false;
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<Sort>("watched");
  const [desc, setDesc] = useState(true);
  const [info, setInfo] = useState<AnimeInfoResponse>({ media: {}, aired: [] });
  // History is read from this browser after mount: until then, show neither cards nor "Nothing watched yet".
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);

  // Air years for the Air date sort, and episodes that came out since (the "Ep 13 · 4d" badge).
  const idsKey = history
    .map((h) => h.id)
    .filter((id): id is number => typeof id === "number")
    .sort((a, b) => a - b)
    .join(",");
  useEffect(() => {
    if (!idsKey) return;
    let live = true;
    fetchAnimeInfo(idsKey.split(",").map(Number).slice(0, 300))
      .then((d) => live && setInfo(d))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [idsKey]);

  /** The newest episode aired this week that's past where the viewer is. */
  const fresh = useMemo(() => {
    const out: Record<string, { episode: number; airingAt: number }> = {};
    for (const a of info.aired) if (!out[a.mediaId] || a.episode > out[a.mediaId].episode) out[a.mediaId] = a;
    return out;
  }, [info.aired]);

  const shown = useMemo(() => {
    const term = q.trim().toLowerCase();
    const list = term ? history.filter((h) => h.title.toLowerCase().includes(term)) : history.slice();
    const year = (h: HistoryEntry) => (typeof h.id === "number" ? info.media[h.id]?.seasonYear : null) ?? 0;
    const by: Record<Sort, (a: HistoryEntry, b: HistoryEntry) => number> = {
      watched: (a, b) => (a.updatedAt ?? 0) - (b.updatedAt ?? 0),
      title: (a, b) => b.title.localeCompare(a.title),
      progress: (a, b) => progress(a) - progress(b),
      aired: (a, b) => year(a) - year(b),
    };
    // "Descending" is each sort's natural first pick: newest, A first, furthest along, newest aired.
    return list.sort((a, b) => (desc ? -1 : 1) * by[sort](a, b) || (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  }, [history, q, sort, desc, info.media]);

  // Last watched reads as a diary, one group per day; the other sorts are one grid.
  const groups = useMemo(() => {
    if (sort !== "watched") return [{ key: "all", label: "", items: shown }];
    const out: { key: string; label: string; items: HistoryEntry[] }[] = [];
    for (const h of shown) {
      const key = dayKey(h.updatedAt);
      if (out.at(-1)?.key !== key) out.push({ key, label: dayLabel(h.updatedAt), items: [] });
      out.at(-1)!.items.push(h);
    }
    return out;
  }, [shown, sort]);

  const sortLabel = SORTS.find((s) => s.id === sort)!.label;

  return (
    <div className="container page whist">
      <h1 className="whist__title">Watch history</h1>
      <div className="whist__body">
        <aside className={`whist__side ${ready && !history.length ? "is-empty" : ""}`}>
          <label className="whist__search">
            <Icon name="search" size={16} />
            <input placeholder="Search history" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search history" />
          </label>
          <div className="whist__sort">
            <Menu
              className="menu--wide"
              label={
                <>
                  <span>{sortLabel}</span>
                  <Icon name="chevron" size={14} />
                </>
              }
            >
              {(close) =>
                SORTS.map((s) => (
                  <MenuItem key={s.id} active={s.id === sort} onClick={() => (setSort(s.id), close())}>
                    {s.label}
                  </MenuItem>
                ))
              }
            </Menu>
            <button
              type="button"
              className={`whist__dir ${desc ? "" : "is-up"}`}
              onClick={() => setDesc((d) => !d)}
              aria-label={desc ? "Reverse order" : "Back to normal order"}
              title="Reverse order"
            >
              <Icon name="sort" size={16} />
            </button>
          </div>
          <label className="whist__row">
            <Icon name="pause" size={16} />
            <span>Pause history</span>
            <span className="switch">
              <input type="checkbox" checked={paused} onChange={(e) => setPrefs({ pauseHistory: e.target.checked })} aria-label="Pause history" />
              <span />
            </span>
          </label>
          <HoldButton className="whist__row whist__clear" hint="Hold to clear all" disabled={!history.length} onConfirm={clearHistory}>
            <Icon name="trash" size={16} />
            <span>Clear all</span>
          </HoldButton>
          {paused ? <p className="whist__note">Paused: new episodes and positions aren&apos;t being saved</p> : null}
        </aside>

        <section className="whist__main">
          {!ready ? null : history.length === 0 ? (
            <div className="nothing">
              <Icon name="play" size={28} />
              <h2>Nothing watched yet</h2>
              <p>Every episode you watch is kept here, with where you stopped.</p>
              <Link href="/search" className="btn btn--primary">
                Find something to watch
              </Link>
            </div>
          ) : shown.length === 0 ? (
            <p className="empty">Nothing matches “{q.trim()}”</p>
          ) : (
            groups.map((g) => (
              <section key={g.key} className="whist__day">
                {g.label ? <h2>{g.label}</h2> : null}
                <div className="whist__grid">
                  {g.items.map((h) => {
                    const f = fresh[h.id];
                    return <HistoryTile key={h.id} h={h} banner={banners[h.id]} fresh={f && f.episode > h.episode ? f : undefined} />;
                  })}
                </div>
              </section>
            ))
          )}
        </section>
      </div>
    </div>
  );
}
