"use client";

// Everything to save a chapter or an episode with: the mark at the end of a chapter's row, and the sheets behind the
// Download buttons on the manga and watch pages. lib/downloads.ts does the work.

import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { pauseSaving, resumeSaving, saveChapters, saveEpisodes } from "@/lib/downloads";
import type { Chapter } from "@/lib/manga/client";
import type { SourceChapters } from "@/lib/manga/sources";
import { canSave, savedId, useSaved, type Saved } from "@/lib/saved";
import { copiesOf, sizeText, videoOrder } from "@/lib/saved-rules";
import { getPosition, type SavedAnime } from "@/lib/storage";
import { Icon } from "./Menu";

const MB = 1024 ** 2;
/** What a chapter usually takes when measured: black and white pages, and the long colour ones of manhwa and manhua. */
const chapterBytes = (country?: string | null) => (["KR", "CN", "TW"].includes(country ?? "") ? 17 : 6.5) * MB;
/** A minute of video: with the subtitles in the picture, and with subtitles of its own. */
const MINUTE_BYTES = { hard: 13.75 * MB, soft: 27 * MB };

const never = () => () => {};
/** Whether this browser can save at all; `video`: whether it can also play a saved episode (iPhones from iOS 17.1). */
export function useCanSave(video = false) {
  return useSyncExternalStore(never, () => canSave() && (!video || "MediaSource" in window || "ManagedMediaSource" in window), () => false);
}

/** How far along a download is, 0 to 1. */
export const partOf = (r: Saved) => (r.total ? r.done / r.total : 0);

export function Ring({ part, children }: { part: number; children?: React.ReactNode }) {
  return (
    <span className="dring" style={{ "--part": part } as React.CSSProperties}>
      {children}
    </span>
  );
}

/** At the end of a row: an arrow to save it, a ring while it saves (tap to pause), a tick once it's on this device. */
export function SaveMark({ rec, name, onSave, off }: { rec?: Saved; name: string; onSave: () => void; off?: boolean }) {
  if (rec?.state === "done")
    return (
      <span className="dmark is-done" title="Saved on this device">
        <Icon name="check" size={13} />
        <span className="sr-only">{name} is saved on this device</span>
      </span>
    );
  if (rec && rec.state !== "failed") {
    const paused = rec.state === "paused";
    const label = `${paused ? "Carry on saving" : "Pause saving"} ${name}`;
    return (
      <button type="button" className="dmark" title={label} aria-label={label} onClick={() => void (paused ? resumeSaving : pauseSaving)(rec.id)}>
        <Ring part={partOf(rec)}>{paused ? <Icon name="play" size={9} /> : null}</Ring>
      </button>
    );
  }
  const label = off ? `${name} can't be saved: no server that allows it has it` : rec ? `${name} didn't save. Try again` : `Download ${name}`;
  return (
    <button type="button" className={`dmark ${rec ? "is-failed" : ""}`} disabled={off} title={label} aria-label={label} onClick={onSave}>
      <Icon name={rec ? "rewatch" : "download"} size={16} />
    </button>
  );
}

/** A dialog; on phones a sheet from the bottom (the same look as the notification question). */
function Sheet({ title, sub, onClose, children }: { title: string; sub: string; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const drag = useRef(0);
  useEffect(() => {
    if (!ref.current?.open) ref.current?.showModal();
  }, []);
  return (
    <dialog ref={ref} className="pask dsheet" aria-labelledby={id} onClose={onClose} onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className="sheet-handle"
        onTouchStart={(e) => (drag.current = e.touches[0].clientY)}
        onTouchEnd={(e) => e.changedTouches[0].clientY - drag.current > 60 && onClose()}
      >
        <span />
      </div>
      <button type="button" className="dsheet__x" onClick={onClose} aria-label="Close">
        <Icon name="close" size={18} />
      </button>
      <h2 id={id}>{title}</h2>
      <p className="dsheet__sub">{sub}</p>
      {children}
    </dialog>
  );
}

function Chips<T extends string>({ name, value, options, onChange }: { name: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="dlchips" role="radiogroup" aria-label={name}>
      {options.map(([v, label]) => (
        <button type="button" key={v} role="radio" aria-checked={v === value} onClick={() => onChange(v)}>
          {label}
        </button>
      ))}
    </div>
  );
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** "Download" beside the chapter list: the next few, everything unread, or the ones you pick. */
export function ChapterSheet({ manga, chapters, sources, progress, onClose }: { manga: SavedAnime; chapters: Chapter[]; sources: SourceChapters; progress: number; onClose: () => void }) {
  const saved = useSaved();
  const [which, setWhich] = useState<"5" | "10" | "all" | "pick">("5");
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  // What can still be saved, oldest first.
  const free = useMemo(() => {
    const have = new Set((saved ?? []).filter((r) => r.state !== "failed").map((r) => r.id));
    return chapters.map((c) => ({ ...c, from: copiesOf(c, sources) })).filter((c) => c.from.length && !have.has(savedId("chapter", manga.id, c.number, c.id)));
  }, [chapters, sources, saved, manga.id]);
  const unread = progress ? free.filter((c) => parseFloat(c.number) > progress) : free;
  const chosen = which === "pick" ? free.filter((c) => picked.has(c.id)) : which === "all" ? unread : unread.slice(0, Number(which));
  // Once some are saved, those say how big this manga's chapters are.
  const mine = (saved ?? []).filter((r) => r.state === "done" && r.kind === "chapter" && r.item.id === manga.id);
  const size = mine.length ? mine.reduce((n, r) => n + r.bytes, 0) / mine.length : chapterBytes(manga.countryOfOrigin);
  const toggle = (id: string) => setPicked((s) => (s.has(id) ? new Set([...s].filter((x) => x !== id)) : new Set([...s, id])));

  return (
    <Sheet title="Download chapters" sub={progress ? `${manga.title}. You're on chapter ${progress}.` : manga.title} onClose={onClose}>
      <Chips name="Which chapters" value={which} onChange={setWhich} options={[["5", "Next 5"], ["10", "Next 10"], ["all", "All unread"], ["pick", "Pick myself"]]} />
      {which === "pick" ? (
        <div className="dpick">
          {[...free].reverse().map((c) => (
            <label key={c.id}>
              <input type="checkbox" checked={picked.has(c.id)} onChange={() => toggle(c.id)} />
              <span>
                {c.number}
                {c.title ? <em>{c.title}</em> : null}
              </span>
            </label>
          ))}
        </div>
      ) : null}
      <p className="dsheet__sum">
        {chosen.length ? (
          <>
            <strong>{count(chosen.length, "chapter")}</strong>, about {sizeText(chosen.length * size)}
          </>
        ) : which === "pick" && free.length ? (
          "Tick the chapters you want."
        ) : (
          "There's nothing left to save here."
        )}
      </p>
      <button
        type="button"
        className="btn btn--primary dsheet__go"
        disabled={!chosen.length}
        onClick={() => {
          void saveChapters(manga, chosen);
          onClose();
        }}
      >
        <Icon name="download" size={17} /> Download
      </button>
    </Sheet>
  );
}

type Episode = { number: number; title: string | null };

/** "Download" on the watch page: which version, and how many. */
export function EpisodeSheet({
  show,
  servers,
  episodes,
  ep,
  audio,
  onClose,
}: {
  show: SavedAnime;
  servers: Parameters<typeof videoOrder>[0];
  /** Every episode that's out, in order. */
  episodes: Episode[];
  ep: number;
  audio: "sub" | "dub";
  onClose: () => void;
}) {
  const saved = useSaved();
  // The two kinds are different servers; one may not have this episode.
  const hasHard = audio === "sub" && !!videoOrder(servers, ep, audio, false)[0]?.endsWith("-hsub");
  const hasSoft = audio === "sub" && !videoOrder(servers, ep, audio, true)[0]?.endsWith("-hsub") && videoOrder(servers, ep, audio, true).length > 0;
  const [soft, setSoft] = useState(!hasHard);
  const [many, setMany] = useState<"1" | "4" | "all">("1");
  const have = new Set((saved ?? []).filter((r) => r.state !== "failed").map((r) => r.id));
  const from = (n: number) => videoOrder(servers, n, audio, soft);
  const free = episodes.filter((e) => from(e.number).length && !have.has(savedId("episode", show.id, String(e.number))));
  const chosen = many === "all" ? free : free.filter((e) => e.number >= ep && e.number < ep + Number(many));
  // The length is only known once it has been played here; most are 24 minutes.
  const minutes = (getPosition(show.id, ep)?.d || ({ MOVIE: 6000, TV_SHORT: 420 }[show.format ?? ""] ?? 1440)) / 60;
  const size = (kind: keyof typeof MINUTE_BYTES) => minutes * MINUTE_BYTES[kind];
  const total = chosen.length * size(soft || audio === "dub" ? "soft" : "hard");
  const version = (kind: "hard" | "soft", name: string, desc: string, ok: boolean) => (
    <label className="dver">
      <input type="radio" name="version" checked={soft === (kind === "soft")} disabled={!ok} onChange={() => setSoft(kind === "soft")} />
      <span>
        <strong>{name}</strong>
        <span>{ok ? desc : "No server has this one for this episode"}</span>
      </span>
      <em>about {sizeText(size(kind))}</em>
    </label>
  );

  return (
    <Sheet title={`Download episode ${ep}`} sub={`${show.title}, ${audio === "dub" ? "English dub" : "sub"}`} onClose={onClose}>
      {audio === "sub" ? (
        <div className="dvers">
          {version("hard", "Smaller file", "English subtitles are part of the picture", hasHard)}
          {version("soft", "Subtitles you can turn off", "Every subtitle language is saved with it", hasSoft)}
        </div>
      ) : null}
      <h3>How many</h3>
      <Chips name="How many episodes" value={many} onChange={setMany} options={[["1", "Just this one"], ["4", "+ next 3"], ["all", `All ${episodes.length}`]]} />
      <p className="dsheet__sum">
        {chosen.length ? (
          <>
            <strong>{count(chosen.length, "episode")}</strong>, about {sizeText(total)}
          </>
        ) : have.has(savedId("episode", show.id, String(ep))) ? (
          "This episode is already in your downloads."
        ) : (
          "No server that allows saving has this one."
        )}
      </p>
      <button
        type="button"
        className="btn btn--primary dsheet__go"
        disabled={!chosen.length}
        onClick={() => {
          void saveEpisodes(show, chosen.map((e) => ({ ...e, from: from(e.number) })), audio, soft, episodes[episodes.length - 1].number);
          onClose();
        }}
      >
        <Icon name="download" size={17} /> Download
      </button>
    </Sheet>
  );
}

const isBusy = (r?: Saved) => !!r && r.state !== "done" && r.state !== "failed";
const useEpisode = (show: SavedAnime["id"], ep: number) => useSaved()?.find((r) => r.id === savedId("episode", show, String(ep)));

/** The watch page's ⋮, with a ring around it while this episode is being saved. */
export function EpisodeDots({ show, ep }: { show: SavedAnime["id"]; ep: number }) {
  const rec = useEpisode(show, ep);
  const dots = <Icon name="dots" />;
  return rec && isBusy(rec) ? <Ring part={partOf(rec)}>{dots}</Ring> : dots;
}

/** Download in the ⋮ menu: opens the sheet to start with, your downloads while it saves, or the saved copy. */
export function EpisodeSave({ show, ep, onPick }: { show: SavedAnime["id"]; ep: number; onPick: () => void }) {
  const able = useCanSave(true);
  const rec = useEpisode(show, ep);
  if (!able) return null;
  const row = (icon: string, text: string) => (
    <>
      <span className="menu__icon">
        <Icon name={icon} />
      </span>
      <span className="menu__label">{text}</span>
    </>
  );
  if (rec?.state === "done")
    return (
      <Link className="menu__item" role="menuitem" href={`/downloads?watch=${rec.id}`}>
        {row("check", "Saved. Play that copy")}
      </Link>
    );
  if (rec && isBusy(rec))
    return (
      <Link className="menu__item" role="menuitem" href="/downloads">
        {row("download", rec.state === "paused" ? "Download paused" : rec.total ? `Saving, ${Math.floor(partOf(rec) * 100)}%` : rec.state === "saving" ? "Download starting" : "Waiting to download")}
      </Link>
    );
  return (
    <button type="button" className="menu__item" role="menuitem" onClick={onPick}>
      {row("download", `Download episode ${ep}`)}
    </button>
  );
}
