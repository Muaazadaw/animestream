"use client";

// What's saved on this device: the list, and the reader and player for it. All one page, with ?read= and ?watch=,
// because without internet it is the only page there is.

import dynamicImport from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "@/components/Menu";
import { partOf, useCanSave } from "@/components/Save";
import { holdNow, online, pauseSaving, removeSaved, resumeSaving, speedNow } from "@/lib/downloads";
import { chaptersOf, markFinished, useSaved, type Saved } from "@/lib/saved";
import { sizeText } from "@/lib/saved-rules";
import { openSettings } from "@/lib/settings-modal";
import { continueFrom, getHistory, getLists, getPosition, isWatched, readTo, saveProgress } from "@/lib/storage";
import { usePrefs } from "@/lib/use-prefs";

const Reader = dynamicImport(() => import("@/components/Reader"), { ssr: false });
const Player = dynamicImport(() => import("@/components/Player"), { ssr: false, loading: () => <div className="player player--placeholder" aria-busy="true" /> });

const hrefOf = (r: Saved) => `/downloads?${r.kind === "chapter" ? "read" : "watch"}=${r.id}`;
const nameOf = (r: Saved) => `${r.kind === "chapter" ? "Chapter" : "Episode"} ${r.number}`;
const shortOf = (r: Saved) => `${r.kind === "chapter" ? "Ch." : "Ep"} ${r.number}`;
const clock = (s: number) => {
  const h = Math.floor(s / 3600);
  const rest = `${Math.floor((s % 3600) / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
  return h ? `${h}:${rest.padStart(5, "0")}` : rest;
};
const byNumber = (a: Saved, b: Saved) => parseFloat(a.number) - parseFloat(b.number);
const sizeOf = (list: Saved[]) => list.reduce((n, r) => n + r.bytes, 0);

/** Whether the internet is gone. Also marks the page, which greys out what needs it (globals.css). */
function useOffline() {
  const [off, setOff] = useState(false);
  useEffect(() => {
    let live = true;
    const look = () => {
      if (!navigator.onLine) setOff(true);
      void online().then((ok) => live && setOff(!ok));
    };
    look();
    window.addEventListener("online", look);
    window.addEventListener("offline", look);
    return () => {
      live = false;
      window.removeEventListener("online", look);
      window.removeEventListener("offline", look);
    };
  }, []);
  useEffect(() => {
    document.documentElement.toggleAttribute("data-offline", off);
    return () => document.documentElement.removeAttribute("data-offline");
  }, [off]);
  return off;
}

export default function Downloads() {
  const params = useSearchParams();
  const all = useSaved();
  const able = useCanSave();
  const offline = useOffline();
  // Opened from the list here: Back is the browser's own.
  const fromList = useRef(false);
  const open = (href: string) => {
    fromList.current = true;
    window.history.pushState(null, "", href);
    window.scrollTo(0, 0);
  };
  const back = () => (fromList.current ? window.history.back() : window.history.replaceState(null, "", "/downloads"));

  const reading = params.get("read");
  const watching = params.get("watch");
  const rec = all?.find((r) => r.id === (reading ?? watching) && r.state === "done");
  const chapters = useMemo(() => (all && rec?.kind === "chapter" ? chaptersOf(all, rec.item.id) : []), [all, rec]);

  if (rec?.kind === "chapter") return <Reader manga={rec.item} chapterId={rec.chapterId!} saved={chapters} onLeave={back} />;
  if (rec) return <Watch key={rec.id} rec={rec} all={all!} offline={offline} onBack={back} />;

  if (!all) return <div className="container page downloads" aria-busy="true" />;
  const busy = all.filter((r) => r.state !== "done");
  const done = all.filter((r) => r.state === "done");
  return (
    <div className="container page downloads">
      <div className="downloads__head">
        <div>
          <h1>{offline ? "Saved on this device" : "Downloads"}</h1>
          {offline ? <p className="muted">Works without internet</p> : null}
        </div>
        <button type="button" className="btn btn--sm" onClick={() => openSettings("downloads")}>
          <Icon name="gear" size={15} /> Settings
        </button>
      </div>
      {reading || watching ? <p className="downloads__note">That one isn&apos;t saved on this device any more.</p> : null}
      {all.length ? (
        <div className="downloads__body">
          {offline ? <CarryOn done={done} onOpen={open} /> : null}
          <div className="downloads__side">
            {busy.length ? <Saving list={busy} /> : null}
            <Space all={all} />
          </div>
          {done.length ? <Titles done={done} onOpen={open} /> : null}
        </div>
      ) : (
        <div className="nothing">
          <Icon name="download" size={28} />
          <h2>{able ? "Nothing saved yet" : "This browser can't save downloads"}</h2>
          <p>
            {able
              ? "On a manga's page, tap the arrow beside a chapter. While watching, tap ⋮ under the video, then Download. Then open them here, with or without internet."
              : "Open Mayoi in an up-to-date Chrome, Safari or Edge, outside of a private window."}
          </p>
        </div>
      )}
      {offline ? <p className="muted downloads__foot">Home, Browse and My List come back when you&apos;re online.</p> : null}
    </div>
  );
}

/** Follows a link inside this page, without asking the server for anything. */
function Open({ rec, onOpen, className, children }: { rec: Saved; onOpen: (href: string) => void; className?: string; children: React.ReactNode }) {
  return (
    <a
      href={hrefOf(rec)}
      className={className}
      onClick={(e) => {
        if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        onOpen(hrefOf(rec));
      }}
    >
      {children}
    </a>
  );
}

/** Without internet: straight back to what you were in the middle of, when it's here. */
function CarryOn({ done, onOpen }: { done: Saved[]; onOpen: (href: string) => void }) {
  const lists = getLists();
  const watched = getHistory().flatMap((h) => {
    const ep = continueFrom(h)?.episode ?? h.episode;
    const rec = done.find((r) => r.kind === "episode" && r.item.id === h.id && Number(r.number) === ep);
    return rec ? [{ rec, at: h.updatedAt }] : [];
  });
  const read = Object.values(lists).flatMap((e) => {
    const rec = done.filter((r) => r.kind === "chapter" && r.item.id === e.id && parseFloat(r.number) > readTo(e)).sort(byNumber)[0];
    return rec && readTo(e) ? [{ rec, at: e.updatedAt }] : [];
  });
  const rec = [...watched, ...read].sort((a, b) => b.at - a.at)[0]?.rec;
  if (!rec) return null;
  const pos = rec.kind === "episode" ? getPosition(rec.item.id, Number(rec.number)) : null;
  const part = pos?.d ? pos.t / pos.d : 0;
  return (
    <Open rec={rec} onOpen={onOpen} className="dgo">
      <span className={`dgo__art ${rec.art ? "is-wide" : ""}`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {rec.art ?? rec.cover ? <img src={rec.art ?? rec.cover} alt="" /> : null}
        {part ? <span className="dgo__part" style={{ width: `${part * 100}%` }} /> : null}
      </span>
      <span className="dsave__text">
        <strong>{rec.item.title}</strong>
        <span>
          {shortOf(rec)} · {pos && part < 0.98 ? `From ${clock(pos.t)}` : "Next up"}
        </span>
      </span>
      <span className="dgo__play">
        <Icon name={rec.kind === "episode" ? "play" : "book"} size={18} />
      </span>
    </Open>
  );
}

/** What is being saved, and what is waiting to be. */
function Saving({ list }: { list: Saved[] }) {
  const prefs = usePrefs();
  const active = (r: Saved) => r.state === "saving" || r.state === "waiting";
  // They go one at a time, in this order.
  const now = list.find(active);
  const hold = now ? holdNow() : null;
  const why = {
    offline: "Waiting for internet. It carries on by itself.",
    wifi: "Waiting for Wi-Fi. You can change this in Settings.",
    limit: `Your ${prefs?.dlLimit} GB are full. Delete something, or raise the limit in Settings.`,
  };
  // What Pause all pauses, or once nothing is left to pause, what Resume all brings back.
  const group = list.filter((r) => (now ? active(r) : r.state === "paused"));
  // A long queue folds away: the first of it, and what needs you, stay in sight.
  const folded = group.length > 3 ? group.slice(1) : [];
  const note = hold
    ? why[hold]
    : [
        now ? "Keep Mayoi open while it saves. If you leave, it carries on from here next time." : "",
        list.some((r) => r.state === "failed") ? "When one won't save, no server has it or this device is full." : "",
      ]
        .filter(Boolean)
        .join(" ");
  const line = (r: Saved) => {
    if (r.state === "failed") return r.bytes ? `Stopped at ${sizeText(r.bytes)}` : "Didn't save";
    if (r.state === "paused") return `Paused${r.bytes ? ` at ${sizeText(r.bytes)}` : ""}`;
    if (r.state === "waiting" || r !== now) return r.bytes ? `Waiting at ${sizeText(r.bytes)}` : "Waiting";
    if (!r.done) return "Starting";
    const all = (r.bytes / r.done) * r.total;
    const min = speedNow() ? Math.ceil((all - r.bytes) / speedNow() / 60) : 0;
    const [got, of] = [sizeText(r.bytes), sizeText(all)];
    return `${got.slice(-2) === of.slice(-2) ? got.slice(0, -3) : got} of ${of}${min ? ` · ${min} min` : ""}`;
  };
  const row = (r: Saved) => {
    const stopped = r.state === "paused" || r.state === "failed";
    const name = `${r.item.title}, ${nameOf(r).toLowerCase()}`;
    const cover = r.cover ?? r.item.cover;
    return (
      <div key={r.id} className={`dsave ${stopped ? `is-${r.state}` : ""}`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {cover ? <img className="dthumb" src={cover} alt="" /> : <span className="dthumb" />}
        <span className="dsave__text">
          <strong>{r.item.title}</strong>
          <span>
            {shortOf(r)} · {line(r)}
          </span>
          {r.done ? (
            <span className="dsave__bar" aria-hidden>
              <i style={{ width: `${partOf(r) * 100}%` }} />
            </span>
          ) : null}
        </span>
        <button type="button" className="dbtn" onClick={() => void (stopped ? resumeSaving : pauseSaving)(r.id)} aria-label={`${stopped ? "Carry on saving" : "Pause"} ${name}`}>
          <Icon name={r.state === "failed" ? "rewatch" : stopped ? "play" : "pause"} size={16} />
        </button>
        <button type="button" className="dbtn" onClick={() => void removeSaved([r.id])} aria-label={`Cancel ${name}`}>
          <Icon name="close" size={16} />
        </button>
      </div>
    );
  };
  return (
    <section className="dcard" aria-label="Saving">
      {group.length > 1 ? (
        <div className="dcard__head">
          <strong>{hold ? "Waiting" : now ? "Saving" : "Paused"}</strong>
          {/* All in one go, without waiting in between, so the next one doesn't start while the rest are being paused. */}
          <button type="button" className="dcard__all" onClick={() => group.forEach((r) => void (now ? pauseSaving : resumeSaving)(r.id))}>
            <Icon name={now ? "pause" : "play"} size={14} /> {now ? "Pause all" : "Resume all"}
          </button>
        </div>
      ) : null}
      {list.filter((r) => !folded.includes(r)).map(row)}
      {folded.length ? (
        <details className="dmore">
          <summary>
            {folded.length} more {now ? "waiting" : "paused"} <Icon name="next" size={16} />
          </summary>
          {folded.map(row)}
        </details>
      ) : null}
      <p className="dcard__note" role="status">
        {note}
      </p>
    </section>
  );
}

/** How much of the storage limit is used, anime and manga apart. */
function Space({ all }: { all: Saved[] }) {
  const prefs = usePrefs();
  const anime = sizeOf(all.filter((r) => r.kind === "episode"));
  const manga = sizeOf(all.filter((r) => r.kind === "chapter"));
  const limit = (prefs?.dlLimit ?? 0) * 1024 ** 3;
  const of = limit || anime + manga || 1;
  return (
    <section className="dspace" aria-label="Storage">
      <strong>{limit ? `${sizeText(anime + manga)} of ${sizeText(limit)}` : `${sizeText(anime + manga)} used`}</strong>
      <span className="dspace__key">
        {anime ? <span>Anime {sizeText(anime)}</span> : null}
        {manga ? <span className="is-manga">Manga {sizeText(manga)}</span> : null}
      </span>
      <span className="dspace__bar" aria-hidden>
        <i style={{ width: `${(anime / of) * 100}%` }} />
        <i style={{ width: `${(manga / of) * 100}%` }} />
      </span>
    </section>
  );
}

/** The saved titles, each opening to its episodes or chapters. */
function Titles({ done, onOpen }: { done: Saved[]; onOpen: (href: string) => void }) {
  const titles = useMemo(() => {
    const map = new Map<string, Saved[]>();
    for (const r of done) {
      const key = `${r.kind}:${r.item.id}`;
      map.set(key, [...(map.get(key) ?? []), r]);
    }
    // The one something was added to last comes first.
    return [...map].map(([key, list]) => ({ key, list: list.sort(byNumber), at: Math.max(...list.map((r) => r.at)) })).sort((a, b) => b.at - a.at);
  }, [done]);
  return (
    <section className="dcard dtitles" aria-label="Saved titles">
      {titles.map(({ key, list }) => {
        const { item, kind } = list[0];
        const cover = list.find((r) => r.cover)?.cover;
        return (
          <details key={key} open={titles.length === 1}>
            <summary>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {cover ? <img className="dthumb" src={cover} alt="" /> : <span className="dthumb" />}
              <span className="dsave__text">
                <strong>{item.title}</strong>
                <span>
                  {list.length} {kind === "episode" ? "episode" : "chapter"}
                  {list.length === 1 ? "" : "s"} · {sizeText(sizeOf(list))}
                </span>
              </span>
              <Icon name="next" size={18} />
            </summary>
            {list.map((r) => (
              <div key={r.id} className={`ditem ${/^(Read|Watched)$/.test(state(r)) ? "is-read" : ""}`}>
                <Open rec={r} onOpen={onOpen}>
                  <Item number={r.number} name={r.title || nameOf(r)} meta={[state(r), sizeText(r.bytes)].filter(Boolean).join(" · ")} />
                </Open>
                <button type="button" className="dbtn" onClick={() => void removeSaved([r.id])} aria-label={`Delete ${item.title}, ${nameOf(r).toLowerCase()}`}>
                  <Icon name="trash" size={16} />
                </button>
              </div>
            ))}
            {list.length > 1 ? (
              <button
                type="button"
                className="dtitles__all"
                onClick={() => window.confirm(`Delete all ${list.length} downloads of ${item.title}?`) && void removeSaved(list.map((r) => r.id))}
              >
                <Icon name="trash" size={14} /> Delete all {list.length}
              </button>
            ) : null}
          </details>
        );
      })}
    </section>
  );
}

/** One saved episode or chapter: its number under the cover, its name under the title. */
function Item({ number, name, meta }: { number: string | number; name: string; meta: string }) {
  return (
    <>
      <span className="ditem__no">{number}</span>
      <span className="dsave__text">
        <strong>{name}</strong>
        <span>{meta}</span>
      </span>
    </>
  );
}

/** "Watched", "12:40 of 24:10", "Read"… */
function state(r: Saved): string {
  if (r.kind === "chapter") return parseFloat(r.number) <= readTo(getLists()[r.item.id]) ? "Read" : "";
  const pos = getPosition(r.item.id, Number(r.number));
  return !pos?.d ? "" : isWatched(pos.t, pos.d) ? "Watched" : `${clock(pos.t)} of ${clock(pos.d)}`;
}

/** A saved episode in Mayoi's own player, with the others of its show below. */
function Watch({ rec, all, offline, onBack }: { rec: Saved; all: Saved[]; offline: boolean; onBack: () => void }) {
  const prefs = usePrefs();
  const ep = Number(rec.number);
  const mine = all.filter((r) => r.kind === "episode" && r.state === "done" && r.item.id === rec.item.id).sort(byNumber);
  const next = mine.find((r) => Number(r.number) > ep);
  const go = (r: Saved) => window.history.replaceState(null, "", hrefOf(r));
  // Where to start, once: the player starts over when this changes.
  const [startAt] = useState(() => {
    const pos = getPosition(rec.item.id, ep);
    return pos && !(pos.d && pos.t >= pos.d - 10) ? pos.t : undefined;
  });
  useEffect(() => markFinished(rec.id, false), [rec.id]);
  // The saved ones, with the gaps between them faded.
  const numbers = Array.from({ length: Number(mine[mine.length - 1].number) - Number(mine[0].number) + 1 }, (_, i) => Number(mine[0].number) + i);

  return (
    <div className="container page downloads downloads--watch">
      <button type="button" className="downloads__back" onClick={onBack}>
        <Icon name="prev" size={16} /> Downloads
      </button>
      {prefs ? (
        <Player
          stream={rec.stream!}
          poster={rec.art ?? rec.cover}
          startAt={startAt}
          autoSkip={prefs.autoSkip}
          autoplayNext={prefs.autoplay}
          autoStart={prefs.autoStart}
          hasNext={!!next}
          onNext={() => next && go(next)}
          onProgress={(time, duration) => {
            // Continue Watching moves on when a later episode was already out.
            saveProgress({ ...rec.item, episode: ep, time, duration, nextAt: (rec.last ?? 0) > ep ? 0 : undefined });
            if (isWatched(time, duration)) markFinished(rec.id);
          }}
        />
      ) : (
        <div className="player player--placeholder" aria-busy="true" />
      )}
      <p className="muted downloads__ep">
        Episode {rec.number} · {rec.item.title}
      </p>
      <h1>{rec.title ?? `Episode ${rec.number}`}</h1>
      <p className="dhere">
        <Icon name="check" size={13} /> Playing from this device
      </p>
      <h2 className="downloads__eps">Episodes</h2>
      <section className="dcard">
        {numbers.map((n) => {
          const r = mine.find((x) => Number(x.number) === n);
          return (
            <div key={n} className={`ditem ${r === rec ? "is-here" : ""} ${r ? "" : "is-missing"}`}>
              {r ? (
                <Open rec={r} onOpen={() => go(r)}>
                  <Item number={n} name={r.title || `Episode ${n}`} meta={r === rec ? "Playing now" : state(r) || "Not watched yet"} />
                </Open>
              ) : (
                <span>
                  <Item number={n} name={`Episode ${n}`} meta="Not saved" />
                </span>
              )}
            </div>
          );
        })}
      </section>
      {offline ? <p className="muted downloads__foot">What you watch now is added to your list when you&apos;re back online.</p> : null}
    </div>
  );
}
