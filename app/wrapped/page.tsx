"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Icon } from "@/components/Menu";
import { fetchAnimeInfo } from "@/lib/notifications";
import { exportState, monthKey, STORAGE_EVENT } from "@/lib/storage";
import type { LibraryState, ListEntry } from "@/lib/state";
import { isManga } from "@/lib/state";

const monthName = (key: string, long = true) => {
  const [y, m] = key.split("-").map(Number);
  return new Date(y, m - 1).toLocaleDateString("en-US", { month: long ? "long" : "short", year: "numeric" });
};
const hrs = (minutes: number) => (minutes >= 600 ? String(Math.round(minutes / 60)) : (minutes / 60).toFixed(1).replace(/\.0$/, ""));
const hrefOf = (id: string | number, manga?: boolean) => (typeof id === "number" || /^\d+$/.test(String(id)) ? `/${manga ? "manga" : "anime"}/${id}` : `/manga/${id}`);

/** The titles of a month that were completed (list entries with that completion date). */
function finishedIn(s: LibraryState, month: string): ListEntry[] {
  return Object.values(s.lists).filter((l) => l.status === "COMPLETED" && l.completedAt?.startsWith(month));
}

export default function WrappedPage() {
  const [state, setState] = useState<LibraryState | null>(null);
  const [picked, setPicked] = useState<string | null>(null);

  useEffect(() => {
    const update = () => setState(exportState());
    update();
    window.addEventListener(STORAGE_EVENT, update);
    setPicked(new URLSearchParams(window.location.search).get("m"));
    return () => window.removeEventListener(STORAGE_EVENT, update);
  }, []);

  const months = useMemo(() => {
    if (!state) return [];
    const all = new Set<string>([monthKey(), ...Object.keys(state.activity ?? {})]);
    for (const l of Object.values(state.lists)) if (l.completedAt && /^\d{4}-\d{2}/.test(l.completedAt)) all.add(l.completedAt.slice(0, 7));
    return [...all].sort().reverse();
  }, [state]);

  // The month in the link, else the last full month if it has anything, else this one.
  const month = useMemo(() => {
    if (picked && /^\d{4}-\d{2}$/.test(picked)) return picked;
    const now = new Date();
    const last = monthKey(new Date(now.getFullYear(), now.getMonth() - 1));
    return state && (state.activity?.[last] || finishedIn(state, last).length) ? last : monthKey();
  }, [picked, state]);

  // Until Wrapped has counted a month itself, titles finished that month on the list (from AniList) fill it in:
  // their episodes and chapters, with minutes from each show's episode length.
  const finished = state ? finishedIn(state, month) : [];
  const extra = finished.filter((l) => !(String(l.id) in (state?.activity?.[month]?.top ?? {})));
  const animeIds = extra.filter((l) => !isManga(l) && typeof l.id === "number").map((l) => l.id as number);
  const idsKey = animeIds.join(",");
  const [lengths, setLengths] = useState<Record<number, number>>({});
  useEffect(() => {
    if (!idsKey) return;
    let cancelled = false;
    fetchAnimeInfo(idsKey.split(",").map(Number))
      .then((r) => !cancelled && setLengths(Object.fromEntries(Object.values(r.media).map((m) => [m.id, m.duration ?? 0]))))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [idsKey]);

  if (!state) return <div className="container page wrap" />;

  const counted = state.activity?.[month];
  const count = (l: ListEntry) => (isManga(l) ? l.progress : l.progress || l.episodes || 0);
  const a = {
    e: (counted?.e ?? 0) + extra.filter((l) => !isManga(l)).reduce((n, l) => n + count(l), 0),
    c: (counted?.c ?? 0) + extra.filter(isManga).reduce((n, l) => n + count(l), 0),
    m:
      (counted?.m ?? 0) +
      extra.filter((l) => !isManga(l)).reduce((n, l) => n + count(l) * ((typeof l.id === "number" && lengths[l.id]) || 24), 0),
  };
  const pool = [
    ...Object.entries(counted?.top ?? {}).map(([id, t]) => [id, t] as const),
    ...extra.map((l) => [String(l.id), { n: count(l), title: l.title, cover: l.cover, manga: isManga(l) || undefined }] as const),
  ];
  const top = pool.filter(([, t]) => t.n > 0).sort((x, y) => y[1].n - x[1].n).slice(0, 5);
  const rated = [...finished].filter((l) => l.score > 0).sort((x, y) => y.score - x.score)[0];
  const empty = !a.e && !a.c && !finished.length;
  const at = months.indexOf(month);
  const newer = at > 0 ? months[at - 1] : null;
  const older = at >= 0 && at < months.length - 1 ? months[at + 1] : null;
  const go = (m: string | null) => m && (setPicked(m), window.history.replaceState(null, "", `/wrapped?m=${m}`));

  return (
    <div className="container page wrap">
      <header className="wrap__head">
        <button className="wrap__nav" onClick={() => go(older)} disabled={!older} aria-label="Earlier month">
          <Icon name="prev" size={16} />
        </button>
        <div>
          <span className="wrap__eyebrow">Mayoi Wrapped{month === monthKey() ? " · so far" : ""}</span>
          <h1>{monthName(month)}</h1>
        </div>
        <button className="wrap__nav" onClick={() => go(newer)} disabled={!newer} aria-label="Later month">
          <Icon name="next" size={16} />
        </button>
      </header>

      {empty ? (
        <p className="wrap__empty">
          Nothing counted for {monthName(month)} yet. Episodes you finish and chapters you read are added here as you go, and a new Wrapped is ready on the first of every month.
        </p>
      ) : (
        <>
          <section className="wrap__stats">
            <div>
              <strong>{hrs(a.m)}</strong>
              <span>hours watched</span>
            </div>
            <div>
              <strong>{a.e}</strong>
              <span>episodes</span>
            </div>
            <div>
              <strong>{a.c}</strong>
              <span>chapters read</span>
            </div>
            <div>
              <strong>{finished.length}</strong>
              <span>{finished.length === 1 ? "title finished" : "titles finished"}</span>
            </div>
          </section>

          {extra.length ? (
            <p className="wrap__note">Includes {extra.length === 1 ? "a title" : `${extra.length} titles`} finished on your list (from AniList), counted by episode and chapter totals.</p>
          ) : null}

          {top.length ? (
            <section className="wrap__block">
              <h2>Most of your month</h2>
              <ol className="wrap__top">
                {top.map(([id, t], i) => (
                  <li key={id}>
                    <Link href={hrefOf(id, t.manga)}>
                      <span className="wrap__rank">{i + 1}</span>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      {t.cover ? <img src={t.cover} alt="" loading="lazy" /> : <span className="wrap__nocover" />}
                      <span className="wrap__body">
                        <strong>{t.title}</strong>
                        <span>
                          {t.n} {t.manga ? (t.n === 1 ? "chapter" : "chapters") : t.n === 1 ? "episode" : "episodes"}
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ol>
            </section>
          ) : null}

          {finished.length ? (
            <section className="wrap__block">
              <h2>Finished</h2>
              <div className="wrap__covers">
                {finished.slice(0, 12).map((l) => (
                  <Link key={l.id} href={hrefOf(l.id, isManga(l))} title={l.title}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {l.cover ? <img src={l.cover} alt={l.title} loading="lazy" /> : <span className="wrap__nocover" />}
                  </Link>
                ))}
              </div>
              {rated ? (
                <p className="wrap__note">
                  Best of them: <strong>{rated.title}</strong>, rated {rated.score}/100.
                </p>
              ) : null}
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}
