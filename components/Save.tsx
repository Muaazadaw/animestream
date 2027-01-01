"use client";

// Everything to download with: the mark at the end of a chapter's row, the sheets behind the Download buttons on the
// manga and watch pages, and how far along a download is. lib/downloads.ts does the work.

import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { episodeUrl, fileInfo, giveFile, holdNow, pauseSaving, removeSaved, resumeSaving, saveChapters, saveEpisodes, shareFile, speedNow, wholeFile, type Hold } from "@/lib/downloads";
import type { Chapter } from "@/lib/manga/client";
import type { SourceChapters } from "@/lib/manga/sources";
import { isIos } from "@/lib/push-client";
import { canSave, episodeId, savedId, useSaved, type Saved } from "@/lib/saved";
import { copiesOf, sizeText, speedText, timeText } from "@/lib/saved-rules";
import type { Audio } from "@/lib/sources/types";
import type { SavedAnime } from "@/lib/storage";
import { usePrefs } from "@/lib/use-prefs";
import type { FileEpisodes } from "@/lib/watch-data";
import { Icon } from "./Menu";
import { useSheet } from "./useSheet";

const MB = 1024 ** 2;
/** What a chapter usually takes when measured: black and white pages, and the long colour ones of manhwa and manhua. */
const chapterBytes = (country?: string | null) => (["KR", "CN", "TW"].includes(country ?? "") ? 17 : 6.5) * MB;

const never = () => () => {};
/** Whether this browser can save at all. */
export function useCanSave() {
  return useSyncExternalStore(never, canSave, () => false);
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

/** Its whole size: known for an episode's file, worked out from the pages that are in for a chapter. */
export const fullSize = (r: Saved) => r.size ?? (r.done ? (r.bytes / r.done) * r.total : 0);

const Numbers = ({ list }: { list: [string, string][] }) => (
  <dl className="dnums">
    {list.map(([name, value]) => (
      <div key={name}>
        <dt>{name}</dt>
        <dd>{value}</dd>
      </div>
    ))}
  </dl>
);

/** The one being saved now: how much is in, how fast it goes, and what is left. */
export function Progress({ rec }: { rec: Saved }) {
  const size = fullSize(rec);
  const left = Math.max(0, size - rec.bytes);
  const going = rec.state === "saving" && speedNow() > 0;
  const ms = going ? (left / speedNow()) * 1000 : 0;
  const percent = Math.floor(partOf(rec) * 100);
  return (
    <div className="dprog">
      <p className="dprog__top">
        <span>{size ? `${sizeText(rec.bytes)} of ${sizeText(size)}` : "Starting"}</span>
        <strong>{percent}%</strong>
      </p>
      <span className="dsave__bar" role="progressbar" aria-label="Downloaded" aria-valuenow={percent}>
        <i style={{ width: `${partOf(rec) * 100}%` }} />
      </span>
      <Numbers
        list={[
          ["Speed", going ? speedText(speedNow()) : "–"],
          ["Left", size ? sizeText(left) : "–"],
          // Past two minutes the seconds only jump about.
          ["Time left", ms ? timeText(ms > 120_000 ? Math.ceil(ms / 60_000) * 60_000 : ms) : "–"],
        ]}
      />
    </div>
  );
}

/** Why nothing is moving although something is waiting. */
export const whyHeld = (hold: Exclude<Hold, null>, limitGb = 0) =>
  ({
    offline: "Waiting for internet. It carries on by itself.",
    wifi: "Waiting for Wi-Fi. You can change this in Settings.",
    limit: `Your ${limitGb} GB are full. Delete something, or raise the limit in Settings.`,
  })[hold];

/** Hands a finished episode to the device. An iPhone only takes it right after a tap, so there the file is put together first. */
export function SaveFileButton({ rec, className }: { rec: Saved; className: string }) {
  const [file, setFile] = useState<File | null>(null);
  const ios = isIos();
  useEffect(() => {
    if (!ios) return;
    let live = true;
    wholeFile(rec).then((f) => live && setFile(f), () => live && void giveFile(rec, true));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- its pieces don't change any more
  }, [rec.id, ios]);
  return (
    <button type="button" className={className} disabled={ios && !file} onClick={() => void (ios ? shareFile(rec, file!) : giveFile(rec, true))}>
      <Icon name="download" size={16} /> {ios ? (file ? "Save to Files" : "Getting it ready") : rec.given ? "Save again" : "Save to this device"}
    </button>
  );
}

/** At the end of a row: an arrow to save it, a ring while it saves (tap to pause), a tick once it's on this device. */
export function SaveMark({ rec, name, onSave, off }: { rec?: Saved; name: string; onSave: () => void; off?: boolean }) {
  if (rec?.state === "done")
    return (
      <span className="dmark is-done" title="Saved on this device">
        <Icon name="check" size={16} />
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
type SheetProps = { title: string; sub: string; onClose: () => void; children: React.ReactNode; /** The buttons. `dismiss` closes the sheet. */ foot: (dismiss: () => void) => React.ReactNode };
function Sheet({ title, sub, foot, onClose, children }: SheetProps) {
  const { sheet, grab, dismiss } = useSheet<HTMLDialogElement>(onClose);
  const id = useId();
  useEffect(() => {
    if (!sheet.current?.open) sheet.current?.showModal();
  }, [sheet]);
  return (
    <dialog ref={sheet} className="pask dsheet" aria-labelledby={id} onClose={onClose} onClick={(e) => e.target === e.currentTarget && dismiss()}>
      <div {...grab}>
        <div className="sheet-handle">
          <span />
        </div>
        <h2 id={id}>{title}</h2>
        <p className="dsheet__sub">{sub}</p>
      </div>
      <button type="button" className="dsheet__x" onClick={dismiss} aria-label="Close">
        <Icon name="close" size={18} />
      </button>
      {children}
      {foot(dismiss)}
    </dialog>
  );
}

const Go = ({ amount, onClick }: { amount: string | null; onClick: () => void }) => (
  <button type="button" className="btn btn--primary dsheet__go" disabled={amount === null} onClick={onClick}>
    <Icon name="download" size={16} /> Download {amount}
  </button>
);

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
    <Sheet
      title="Download chapters"
      sub={progress ? `${manga.title}. You're on chapter ${progress}.` : manga.title}
      onClose={onClose}
      foot={(dismiss) => (
        <Go
          amount={chosen.length ? count(chosen.length, "chapter") : null}
          onClick={() => {
            void saveChapters(manga, chosen);
            dismiss();
          }}
        />
      )}
    >
      <Chips name="Which chapters" value={which} onChange={setWhich} options={[["5", "Next 5"], ["10", "Next 10"], ["all", "All unread"], ["pick", "Choose"]]} />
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
          `About ${sizeText(chosen.length * size)}`
        ) : which === "pick" && free.length ? (
          "Tick the chapters you want"
        ) : (
          "There's nothing left to save here"
        )}
      </p>
    </Sheet>
  );
}

const isBusy = (r?: Saved) => !!r && r.state !== "done" && r.state !== "failed";

/** This episode's download: the one on its way, or else the newest. */
function useEpisode(show: SavedAnime["id"], ep: number) {
  const mine = (useSaved() ?? []).filter((r) => r.id === episodeId(show, ep, "sub") || r.id === episodeId(show, ep, "dub"));
  return mine.find(isBusy) ?? mine.at(-1);
}

/**
 * "Download" on the watch page: sub or dub and how many, when there is a choice. After that the same sheet follows it,
 * down to how long it took.
 */
export function EpisodeSheet({ show, files, titles, ep, audio, onClose }: { show: SavedAnime; files: FileEpisodes; titles: Record<number, { title?: string | null }>; ep: number; audio: Audio; onClose: () => void }) {
  const saved = useSaved();
  const prefs = usePrefs();
  const current = useEpisode(show.id, ep);
  const both = files.sub.includes(ep) && files.dub.includes(ep);
  const [picked, setPicked] = useState<Audio>(current?.audio ?? audio);
  const which: Audio = both ? picked : files.dub.includes(ep) ? "dub" : "sub";
  const [many, setMany] = useState<"one" | "next" | "all">("one");
  const [size, setSize] = useState<number | null>();

  const rec = saved?.find((r) => r.id === episodeId(show.id, ep, which));
  // Downloaded before, and not kept here any more: it can come again.
  const here = rec && (rec.state !== "done" || rec.bytes > 0) ? rec : undefined;
  const have = new Set((saved ?? []).filter((r) => r.state !== "failed" && (r.state !== "done" || r.bytes > 0)).map((r) => r.id));
  const list = [...files[which]].sort((a, b) => a - b);
  // Only episodes that are out and have a file: a show that's still running has fewer, or none.
  const next = list.filter((n) => n > ep).slice(0, 3);
  const chosen = (many === "all" ? list : many === "next" ? [ep, ...next] : [ep]).filter((n) => !have.has(episodeId(show.id, n, which)));
  const counts: ["one" | "next" | "all", string][] = [["one", "This one"]];
  // By number, so it's clear that this one is included.
  if (next.length) counts.push(["next", `Ep ${ep}–${next.at(-1)}`]);
  if (list.length > next.length + 1) counts.push(["all", `All ${list.length}`]);

  useEffect(() => {
    const abort = new AbortController();
    setSize(undefined);
    fileInfo(episodeUrl(show.id, ep, which), abort.signal).then((i) => setSize(i.size), () => abort.signal.aborted || setSize(null));
    return () => abort.abort();
  }, [show.id, ep, which]);

  // One sheet throughout: it stays where it is when Download turns it into the progress.
  const about = { sub: `${show.title}${which === "dub" ? ", English dub" : ""}`, onClose };
  if (here) {
    const { state } = here;
    const done = state === "done";
    const stopped = state === "paused" || state === "failed";
    const hold = state === "waiting" ? holdNow() : null;
    const more = (saved ?? []).filter((r) => r.kind === "file" && r.id !== here.id && isBusy(r)).length;
    return (
      <Sheet
        {...about}
        title={`Episode ${ep} ${{ done: "is downloaded", failed: "stopped", paused: "is paused", waiting: "is waiting", saving: "is downloading" }[state]}`}
        foot={() =>
          done ? (
            <SaveFileButton rec={here} className={`btn ${here.given ? "" : "btn--primary"} dsheet__go`} />
          ) : (
            <div className="dsheet__two">
              <button type="button" className="btn" onClick={() => void removeSaved([here.id])}>
                Cancel
              </button>
              <button type="button" className="btn btn--primary" onClick={() => void (stopped ? resumeSaving : pauseSaving)(here.id)}>
                <Icon name={state === "failed" ? "rewatch" : stopped ? "play" : "pause"} size={16} /> {state === "failed" ? "Try again" : stopped ? "Carry on" : "Pause"}
              </button>
            </div>
          )
        }
      >
        {done ? <Took rec={here} /> : <Progress rec={here} />}
        <p className="dsheet__note" role="status">
          {done
            ? here.given
              ? here.tapped
                ? "It's in your device's downloads and plays in any video app."
                : "Sent to your device's downloads, and plays in any video app. Not there? Tap Save again."
              : "Save it to your device to watch it in any video app."
            : hold
              ? whyHeld(hold, prefs?.dlLimit)
              : state === "failed"
                ? "The file couldn't be reached, or this device is full."
                : state === "paused"
                  ? "It carries on from here, also after you close Mayoi."
                  : "Keep Mayoi open while it downloads. If you leave, it carries on from here next time."}{" "}
          <Link href="/downloads">{more ? `${count(more, "more episode")} after this` : "All downloads"}</Link>
        </p>
      </Sheet>
    );
  }
  const unit = chosen.length > 1;
  return (
    <Sheet
      {...about}
      title={`Download episode ${ep}`}
      foot={() => (
        <Go
          amount={size ? (unit ? count(chosen.length, "episode") : "") : null}
          onClick={() => void saveEpisodes(show, chosen.map((n) => ({ number: n, title: titles[n]?.title ?? null })), which)}
        />
      )}
    >
      {both || counts.length > 1 ? (
        <div className="dsheet__picks">
          {both ? <Chips name="Version" value={which} onChange={setPicked} options={[["sub", "Sub"], ["dub", "Dub"]]} /> : null}
          {counts.length > 1 ? <Chips name="How many episodes" value={many} onChange={setMany} options={counts} /> : null}
        </div>
      ) : null}
      <p className="dsheet__sum">
        {size
          ? `${unit ? "About " : ""}${sizeText(size * chosen.length)}, saved as ${unit ? "video files" : "a video file"} on this device`
          : size === null
            ? "This episode's file can't be reached right now"
            : "Looking up the size"}
      </p>
    </Sheet>
  );
}

/** How a finished episode's download went. */
export const tookOf = (r: Saved) => ({ time: timeText(r.ms ?? 0), speed: speedText((r.size ?? 0) / Math.max(1, (r.ms ?? 0) / 1000)) });
const Took = ({ rec }: { rec: Saved }) => <Numbers list={[["Size", sizeText(rec.size ?? 0)], ["Took", tookOf(rec).time], ["Average speed", tookOf(rec).speed]]} />;

/** The watch page's ⋮, with a ring around it while this episode is being downloaded. */
export function EpisodeDots({ show, ep }: { show: SavedAnime["id"]; ep: number }) {
  const rec = useEpisode(show, ep);
  const dots = <Icon name="dots" />;
  return rec && isBusy(rec) ? <Ring part={partOf(rec)}>{dots}</Ring> : dots;
}

/** Download in the ⋮ menu. */
export function EpisodeSave({ show, ep, onPick }: { show: SavedAnime["id"]; ep: number; onPick: () => void }) {
  const rec = useEpisode(show, ep);
  const label = !rec || rec.state === "failed" ? `Download episode ${ep}` : rec.state === "done" ? "Downloaded" : rec.state === "paused" ? "Download paused" : rec.total ? `Downloading, ${Math.floor(partOf(rec) * 100)}%` : "Waiting to download";
  return (
    <button type="button" className="menu__item" role="menuitem" onClick={onPick}>
      <span className="menu__icon">
        <Icon name={rec?.state === "done" ? "check" : "download"} />
      </span>
      <span className="menu__label">{label}</span>
    </button>
  );
}
