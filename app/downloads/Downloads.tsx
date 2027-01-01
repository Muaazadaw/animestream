"use client";

// What's being downloaded, the chapters saved to read here (and the reader for them), and the episodes this device got
// as files. All one page, with ?read=, because without internet it is the only page there is.

import dynamicImport from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "@/components/Menu";
import { fullSize, partOf, Progress, SaveFileButton, tookOf, useCanSave, whyHeld } from "@/components/Save";
import { holdNow, online, pauseSaving, removeSaved, resumeSaving } from "@/lib/downloads";
import { chaptersOf, useSaved, type Saved } from "@/lib/saved";
import { sizeText } from "@/lib/saved-rules";
import { openSettings } from "@/lib/settings-modal";
import { getLists, readTo } from "@/lib/storage";
import { usePrefs } from "@/lib/use-prefs";

const Reader = dynamicImport(() => import("@/components/Reader"), { ssr: false });

const hrefOf = (r: Saved) => `/downloads?read=${r.id}`;
const nameOf = (r: Saved) => `${r.kind === "chapter" ? "Chapter" : "Episode"} ${r.number}`;
const shortOf = (r: Saved) => `${r.kind === "chapter" ? "Ch." : "Ep"} ${r.number}${r.audio === "dub" ? " dub" : ""}`;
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
  const rec = all?.find((r) => r.id === reading && r.kind === "chapter" && r.state === "done");
  const chapters = useMemo(() => (all && rec ? chaptersOf(all, rec.item.id) : []), [all, rec]);

  if (rec) return <Reader manga={rec.item} chapterId={rec.chapterId!} saved={chapters} onLeave={back} />;

  if (!all) return <div className="container page downloads" aria-busy="true" />;
  const busy = all.filter((r) => r.state !== "done");
  const files = all.filter((r) => r.state === "done" && r.kind === "file").sort((a, b) => b.at - a.at);
  const done = all.filter((r) => r.state === "done" && r.kind !== "file");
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
      {reading ? <p className="downloads__note">That one isn&apos;t saved on this device any more.</p> : null}
      {all.length ? (
        <div className="downloads__body">
          {offline ? <CarryOn done={done} onOpen={open} /> : null}
          <div className="downloads__side">
            {busy.length ? <Saving list={busy} /> : null}
            <Space all={all} />
          </div>
          {done.length || files.length ? (
            <div className="downloads__main">
              {files.length ? <Files list={files} /> : null}
              {done.length ? <Titles done={done} onOpen={open} /> : null}
            </div>
          ) : null}
        </div>
      ) : (
        <div className="nothing">
          <Icon name="download" size={28} />
          <h2>{able ? "Nothing saved yet" : "This browser can't save downloads"}</h2>
          <p>
            {able
              ? "On a manga's page, tap the arrow beside a chapter. Then open it here, with or without internet."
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
  const rec = Object.values(getLists())
    .flatMap((e) => {
      const next = done.filter((r) => r.kind === "chapter" && r.item.id === e.id && parseFloat(r.number) > readTo(e)).sort(byNumber)[0];
      return next && readTo(e) ? [{ next, at: e.updatedAt }] : [];
    })
    .sort((a, b) => b.at - a.at)[0]?.next;
  if (!rec) return null;
  return (
    <Open rec={rec} onOpen={onOpen} className="dgo">
      <span className="dgo__art">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {rec.cover ? <img src={rec.cover} alt="" /> : null}
      </span>
      <span className="dsave__text">
        <strong>{rec.item.title}</strong>
        <span>{shortOf(rec)} · Next up</span>
      </span>
      <span className="dgo__play">
        <Icon name="book" size={18} />
      </span>
    </Open>
  );
}

/** What is being saved, and what is waiting to be. */
function Saving({ list }: { list: Saved[] }) {
  const prefs = usePrefs();
  const active = (r: Saved) => r.state === "saving" || r.state === "waiting";
  // They go one at a time, in this order.
  const now = list.find((r) => r.state === "saving") ?? list.find(active);
  const hold = now ? holdNow() : null;
  // What Pause all pauses, or once nothing is left to pause, what Resume all brings back.
  const group = list.filter((r) => (now ? active(r) : r.state === "paused"));
  // A long queue folds away: the first of it, and what needs you, stay in sight.
  const first = now ?? group[0];
  const folded = group.length > 3 ? group.filter((r) => r !== first) : [];
  const note = hold
    ? whyHeld(hold, prefs?.dlLimit)
    : [
        now ? "Keep Mayoi open while it downloads. If you leave, it carries on from here next time." : "",
        list.some((r) => r.state === "failed") ? "When one stops, no server has it or this device is full." : "",
      ]
        .filter(Boolean)
        .join(" ");
  const line = (r: Saved) => {
    if (r.state === "failed") return r.bytes ? `Stopped at ${sizeText(r.bytes)}` : "Didn't download";
    if (r.state === "paused") return `Paused${r.bytes ? ` at ${sizeText(r.bytes)}` : ""}`;
    if (r !== now || r.state === "waiting") return r.bytes ? `Waiting at ${sizeText(r.bytes)}` : "Waiting";
    return r.title ?? "";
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
            {[shortOf(r), line(r)].filter(Boolean).join(" · ")}
          </span>
          {r.done && !(r === now && r.state === "saving") ? (
            <span className="dsave__bar" aria-hidden>
              <i style={{ width: `${partOf(r) * 100}%` }} />
            </span>
          ) : null}
        </span>
        <button type="button" className="dbtn" onClick={() => void (stopped ? resumeSaving : pauseSaving)(r.id)} aria-label={`${stopped ? "Carry on downloading" : "Pause"} ${name}`}>
          <Icon name={r.state === "failed" ? "rewatch" : stopped ? "play" : "pause"} size={16} />
        </button>
        <button type="button" className="dbtn" onClick={() => void removeSaved([r.id])} aria-label={`Cancel ${name}`}>
          <Icon name="close" size={16} />
        </button>
        {r === now && r.state === "saving" ? <Progress rec={r} /> : null}
      </div>
    );
  };
  return (
    <section className="dcard" aria-label="Downloading">
      {group.length > 1 ? (
        <div className="dcard__head">
          <strong>{hold ? "Waiting" : now ? "Downloading" : "Paused"}</strong>
          {/* All in one go, without waiting in between, so the next one doesn't start while the rest are being paused. */}
          <button type="button" className="dcard__all" onClick={() => group.forEach((r) => void (now ? pauseSaving : resumeSaving)(r.id))}>
            <Icon name={now ? "pause" : "play"} size={14} /> {now ? "Pause all" : "Resume all"}
          </button>
        </div>
      ) : null}
      {[...list.filter((r) => r === now), ...list.filter((r) => r !== now && !folded.includes(r))].map(row)}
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

/** The episodes this device got as files. Mayoi can't see or delete those; this is the list of them, and how fast they came. */
function Files({ list }: { list: Saved[] }) {
  return (
    <section className="dcard dfiles" aria-labelledby="dfiles">
      <div className="dcard__head">
        <h2 id="dfiles">Episodes</h2>
      </div>
      {list.map((r) => {
        const { time, speed } = tookOf(r);
        return (
          <div key={r.id} className="dsave">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {r.item.cover ? <img className="dthumb" src={r.item.cover} alt="" /> : <span className="dthumb" />}
            <span className="dsave__text">
              <strong>{r.item.title}</strong>
              <span>{[shortOf(r), r.title].filter(Boolean).join(" · ")}</span>
              <span>
                {sizeText(fullSize(r))} in {time} · {speed}
              </span>
            </span>
            {r.bytes ? <SaveFileButton rec={r} className={`btn btn--sm ${r.given ? "" : "btn--primary"}`} /> : null}
            <button type="button" className="dbtn" onClick={() => void removeSaved([r.id])} aria-label={`Take ${r.item.title}, ${nameOf(r).toLowerCase()} off this list`}>
              <Icon name="close" size={16} />
            </button>
          </div>
        );
      })}
      <p className="dcard__note">
        {!list.some((r) => r.given)
          ? "Save them to your device to watch them in any video app."
          : list.some((r) => r.given && !r.tapped && r.bytes)
            ? "They go to your device's own downloads. If your browser asks whether Mayoi may download several files, allow it. Is one missing? Tap Save again within a day."
            : "They're in your device's own downloads and play in any video app."}
      </p>
    </section>
  );
}

/** How much of the storage limit is used, anime and manga apart. */
function Space({ all }: { all: Saved[] }) {
  const prefs = usePrefs();
  const anime = sizeOf(all.filter((r) => r.kind !== "chapter"));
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
            {kind === "episode" ? <p className="dcard__note">Episodes don&apos;t open here any more. Delete these to free the space.</p> : null}
            {list.map((r) => (
              <div key={r.id} className={`ditem ${isRead(r) ? "is-read" : ""}`}>
                {kind === "chapter" ? (
                  <Open rec={r} onOpen={onOpen}>
                    <Item number={r.number} name={r.title || nameOf(r)} meta={[isRead(r) ? "Read" : "", sizeText(r.bytes)].filter(Boolean).join(" · ")} />
                  </Open>
                ) : (
                  <span>
                    <Item number={r.number} name={r.title || nameOf(r)} meta={sizeText(r.bytes)} />
                  </span>
                )}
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

const isRead = (r: Saved) => r.kind === "chapter" && parseFloat(r.number) <= readTo(getLists()[r.item.id]);
