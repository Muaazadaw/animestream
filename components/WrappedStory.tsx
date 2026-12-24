"use client";

import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import type { AnimeInfo } from "@/app/api/anime-info/route";
import { Icon } from "@/components/Menu";
import { getPrefs, setPrefs } from "@/lib/storage";
import { playMusic, type Part } from "@/lib/wrapped-music";
import { amountText, type Recap, type RecapDay, type RecapTitle, type recapGenres, type viewerKind } from "@/lib/wrapped";

export const monthName = (key: string, year = true) => {
  const [y, m] = key.split("-").map(Number);
  return new Date(y, m - 1).toLocaleDateString("en-US", { month: "long", ...(year ? { year: "numeric" } : {}) });
};
export const hourText = (h: number) => `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}`;
/** Whole hours, with one decimal below ten. */
const hoursIn = (minutes: number) => (minutes < 600 ? Math.round(minutes / 6) / 10 : Math.round(minutes / 60));
export const timeText = (minutes: number) => {
  if (minutes < 60) return minutes === 1 ? "1 minute" : `${minutes} minutes`;
  const h = hoursIn(minutes);
  return h === 1 ? "1 hour" : `${h.toLocaleString("en-US")} hours`;
};
/** 0–4: how much of the month's busiest day this one was (a month of single episodes stays at the low end). */
export const heat = (d: RecapDay, r: Recap) => (r.busiest ? Math.ceil(((d.e + d.c) / Math.max(4, r.busiest.e + r.busiest.c)) * 4) : 0);

const still = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Which parts of the music play on which card: it starts small, holds its breath for the guess and calms down at the end. */
const MUSIC: Record<string, Part[]> = {
  open: ["keys"],
  time: ["keys", "beat"],
  guess: ["keys"],
  guessed: ["keys", "beat", "lead"],
  top: ["keys", "beat", "lead"],
  days: ["keys", "beat"],
  kind: ["keys", "beat", "lead"],
  sum: ["keys", "lead"],
};

/** A number that counts up to its value once. */
function CountUp({ to }: { to: number }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (still()) return setN(to);
    let frame = 0;
    const began = performance.now();
    const step = (now: number) => {
      const p = Math.min(1, (now - began) / 1400);
      setN(p < 1 ? Math.round(to * (1 - (1 - p) ** 4)) : to);
      if (p < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [to]);
  return <>{n.toLocaleString("en-US")}</>;
}

/** The top title among three others of its kind, in an order that isn't the ranking. Null when there's nothing to guess. */
function guessFrom(titles: RecapTitle[]) {
  const top = titles[0];
  const options = titles.filter((t) => t.manga === top?.manga).slice(0, 4);
  if (options.length < 3 || options[1].n === top.n) return null;
  return options.sort((a, b) => a.title.localeCompare(b.title));
}

type Props = {
  r: Recap;
  media: Record<string, AnimeInfo>;
  genres: ReturnType<typeof recapGenres>;
  kind: ReturnType<typeof viewerKind>;
  versus: string | null;
  onClose: () => void;
};

/**
 * The month as a story: a few full-screen cards that move on by themselves. Tap the right or left side (or swipe, or
 * the arrow keys) to move, hold to pause, pull down or Esc to leave. With reduced motion it
 * still plays, with fades instead of movement: Windows reports that whenever its animation effects are off.
 * Music plays along; the speaker button or M turns it off, which is remembered.
 */
export default function WrappedStory({ r, media, genres, kind, versus, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [at, setAt] = useState(0);
  const [paused, setPaused] = useState(false);
  const [held, setHeld] = useState(false);
  const [guess, setGuess] = useState<string | null>(null);
  const press = useRef<{ x: number; y: number; t: number; button: boolean } | null>(null);
  const tapped = useRef(0);
  const [sound, setSound] = useState(() => getPrefs().wrappedMusic);
  const music = useRef<ReturnType<typeof playMusic> | null>(null);
  const toggleSound = () => (setSound(!sound), setPrefs({ wrappedMusic: !sound }));

  useEffect(() => {
    dialog.current?.showModal();
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  const name = monthName(r.month, false);
  const top = r.titles[0];
  const options = guessFrom(r.titles);
  const count = r.titles.length || r.finished.length;
  const covers = r.titles.flatMap((t) => (t.cover ? [t.cover] : []));
  const hours = r.minutes >= 60;
  const films = Math.round(r.minutes / 120);
  const [y, m] = r.month.split("-").map(Number);

  const slides: { key: string; flood?: boolean; wait?: boolean; body: ReactNode }[] = [
    {
      key: "open",
      body: (
        <>
          {covers.length > 2 ? (
            <div className="wstory__wall" aria-hidden>
              {Array.from({ length: 20 }, (_, i) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={i} src={covers[i % covers.length]} alt="" />
              ))}
            </div>
          ) : null}
          <div className="wstory__foot">
            <h2>Your {name}</h2>
            <p>{count === 1 ? "One title had all your attention." : `${count} titles, one month. Let's go through it.`}</p>
          </div>
        </>
      ),
    },
    ...(r.episodes || r.chapters
      ? [
          {
            key: "time",
            flood: true,
            body: (
              <>
                <p>{r.episodes ? "You watched anime for" : "You read"}</p>
                <strong className="wstory__big">
                  <CountUp to={!r.episodes ? r.chapters : hours ? hoursIn(r.minutes) : r.minutes} />
                </strong>
                <h2>{!r.episodes ? (r.chapters === 1 ? "chapter" : "chapters") : hours ? (hoursIn(r.minutes) === 1 ? "hour" : "hours") : "minutes"}</h2>
                {r.episodes ? (
                  <p>
                    {amountText(r.episodes, 0)}
                    {films >= 3 ? `, or about ${films} films back to back` : ""}.
                  </p>
                ) : null}
                {r.episodes && r.chapters ? <p>Then {amountText(0, r.chapters)} on top.</p> : null}
                {versus ? <p>{versus}.</p> : null}
              </>
            ),
          },
        ]
      : []),
    ...(options
      ? [
          {
            key: "guess",
            wait: !guess,
            body: (
              <>
                <h2>{guess ? (guess === top.id ? "You know yourself." : "Not quite.") : `Which one did you ${top.manga ? "read" : "watch"} the most?`}</h2>
                <div className={`wstory__guess ${guess ? "is-done" : ""}`}>
                  {options.map((t) => (
                    <button key={t.id} disabled={!!guess} onClick={() => setGuess(t.id)} className={guess ? (t.id === top.id ? "is-right" : t.id === guess ? "is-wrong" : "") : ""}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      {t.cover ? <img src={t.cover} alt="" /> : null}
                      <span>
                        {t.title}
                        {guess ? <b>{t.manga ? amountText(0, t.n) : amountText(t.n, 0)}</b> : null}
                      </span>
                    </button>
                  ))}
                </div>
              </>
            ),
          },
        ]
      : []),
    ...(r.titles.length > 1
      ? [
          {
            key: "top",
            body: (
              <>
                <h2>Your top {Math.min(5, r.titles.length)}</h2>
                <ol className="wstory__top">
                  {r.titles.slice(0, 5).map((t, i, list) => (
                    // Revealed from the last to the first.
                    <li key={t.id} style={{ animationDelay: `${(list.length - 1 - i) * 0.45}s` }}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      {t.cover ? <img src={t.cover} alt="" /> : null}
                      <span>
                        <strong>{t.title}</strong>
                        {t.manga ? amountText(0, t.n) : amountText(t.n, 0)}
                      </span>
                    </li>
                  ))}
                </ol>
              </>
            ),
          },
        ]
      : []),
    ...(r.busiest && r.active > 2
      ? [
          {
            key: "days",
            body: (
              <>
                <h2>{r.streak.days > 2 ? `${r.streak.days} days in a row` : `${r.active} days with something on`}</h2>
                <div className="wrap__cal wstory__cal" aria-hidden>
                  {r.days.map((d) => (
                    <i
                      key={d.day}
                      data-heat={heat(d, r)}
                      className={d.day === r.busiest!.day ? "is-active" : ""}
                      style={{ animationDelay: `${0.2 + d.day * 0.04}s`, ...(d.day === 1 ? { gridColumnStart: ((new Date(y, m - 1, 1).getDay() + 6) % 7) + 1 } : {}) }}
                    >
                      {d.day}
                    </i>
                  ))}
                </div>
                <p>
                  {name} {r.busiest.day} was the big one: {amountText(r.busiest.e, r.busiest.c)}.
                </p>
              </>
            ),
          },
        ]
      : []),
    {
      key: "kind",
      flood: true,
      body: (
        <>
          <span className="wstory__icon">
            <Icon name={kind.icon} size={72} />
          </span>
          <p>Your type</p>
          <h2 className="wstory__name">{kind.name}</h2>
          <p>{kind.why}</p>
          {genres[0] ? <p>Mostly in the mood for {genres.slice(0, 2).map((g) => g.name).join(" and ")}.</p> : null}
        </>
      ),
    },
    {
      key: "sum",
      wait: true,
      body: (
        <>
          <div className="wstory__card">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {top && (media[top.id]?.bannerImage || top.cover) ? <img src={(media[top.id]?.bannerImage || top.cover)!} alt="" /> : null}
            <h2>{monthName(r.month)}</h2>
            <dl>
              {(
                [
                  r.episodes ? ["Watched", timeText(r.minutes)] : null,
                  r.episodes ? ["Episodes", r.episodes.toLocaleString("en-US")] : null,
                  r.chapters ? ["Chapters", r.chapters.toLocaleString("en-US")] : null,
                  r.finished.length ? ["Finished", String(r.finished.length)] : null,
                  r.streak.days > 1 ? ["Streak", `${r.streak.days} days`] : null,
                  ["Type", kind.name],
                ].filter(Boolean) as [string, string][]
              ).map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
            {top ? (
              <p>
                Mostly <b>{top.title}</b>
              </p>
            ) : null}
            <small>mayoi.co</small>
          </div>
          <div className="wstory__end">
            <button className="btn" onClick={() => (setGuess(null), setAt(0))}>
              <Icon name="rewatch" size={16} /> Again
            </button>
            <button className="btn btn--primary" onClick={() => dialog.current?.close()}>
              See the whole month
            </button>
          </div>
        </>
      ),
    },
  ];
  const last = slides.length - 1;
  const slide = slides[Math.min(at, last)];
  const move = (by: number) => setAt((n) => Math.min(last, Math.max(0, n + by)));

  useEffect(() => {
    if (!sound) return;
    try {
      music.current = playMusic();
    } catch {
      // No sound on this device: the story plays on without it.
    }
    return () => {
      music.current?.stop();
      music.current = null;
    };
  }, [sound]);
  useEffect(() => {
    // A button that switches itself off (a guess, Next on the last card) takes the focus with it, and then no key works.
    const on = document.activeElement;
    if (!at || !dialog.current?.contains(on) || on?.matches(":disabled")) dialog.current?.focus();
  }, [at, guess]);
  const scene = slide.key === "guess" && guess ? "guessed" : slide.key;
  useEffect(() => music.current?.parts(MUSIC[scene]), [scene, sound]);
  useEffect(() => {
    // Every tap counts as held for a moment: only a real hold quiets the music.
    const t = setTimeout(() => music.current?.hush(paused || held), held && !paused ? 350 : 0);
    return () => clearTimeout(t);
  }, [paused, held, sound]);

  useEffect(() => {
    // A card that fits needs no scrolling. Left to the browser, a thumb that slides a little on a low screen counts as a
    // scroll and the tap is lost, and after a quick swipe Chrome ignores the next tap on a button.
    const el = dialog.current;
    const still = (e: TouchEvent) => {
      // Stopping a move also stops the click, and a finger pressing a button always moves a little.
      const p = press.current;
      if (p?.button && Math.hypot(e.touches[0].clientX - p.x, e.touches[0].clientY - p.y) < 10) return;
      const card = el?.querySelector(".wstory__slide");
      const scrolls = card && card.scrollHeight > card.clientHeight && getComputedStyle(card).overflowY === "auto";
      if (!scrolls && e.cancelable) e.preventDefault();
    };
    el?.addEventListener("touchmove", still, { passive: false });
    return () => el?.removeEventListener("touchmove", still);
  }, []);

  const onUp = (e: PointerEvent<HTMLDivElement>) => {
    const p = press.current;
    press.current = null;
    setHeld(false);
    if (!p) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    if (dy > 90 && dy > Math.abs(dx)) dialog.current?.close();
    else if (Math.abs(dx) > 50) move(dx < 0 ? 1 : -1);
    // A thumb rolls a little as it taps.
    else if (!p.button && e.timeStamp - p.t < 350 && Math.abs(dy) < 40) {
      tapped.current = e.timeStamp;
      const box = e.currentTarget.getBoundingClientRect();
      move(e.clientX - box.left < box.width * 0.3 ? -1 : 1);
    }
  };

  return (
    <dialog
      ref={dialog}
      className="wstory"
      tabIndex={-1}
      aria-label={`Your ${monthName(r.month)}`}
      onClose={onClose}
      onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight") move(1);
        else if (e.key === "ArrowLeft") move(-1);
        else if (e.key.toLowerCase() === "m" && !e.ctrlKey && !e.metaKey) toggleSound();
        else if (e.key === " " && !(e.target as HTMLElement).closest("button")) setPaused((x) => !x);
        else return;
        e.preventDefault();
      }}
    >
      <button className="wstory__side" onClick={() => move(-1)} disabled={at === 0} aria-label="Back">
        <Icon name="prev" size={22} />
      </button>
      <div
        className={`wstory__stage ${slide.flood ? "is-flood" : ""} ${paused || held ? "is-paused" : ""}`}
        onPointerDown={(e) => {
          // A finger may start its swipe on a button (the covers to guess from fill the card); a tap there is the button's own.
          const button = !!(e.target as HTMLElement).closest("button, a");
          tapped.current = 0;
          if (e.button !== 0 || (button && e.pointerType === "mouse")) return;
          press.current = { x: e.clientX, y: e.clientY, t: e.timeStamp, button };
          if (button) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          setHeld(true);
        }}
        onPointerUp={onUp}
        onPointerCancel={() => ((press.current = null), setHeld(false))}
        // The browser's click comes after the tap has changed the card, so it would press a button of the new one:
        // guess by itself, or close the story on the last card.
        onClickCapture={(e) => e.timeStamp - tapped.current < 500 && e.stopPropagation()}
        onContextMenu={(e) => e.preventDefault()}
      >
        <div className="wstory__bars" aria-hidden>
          {slides.map((s, i) => (
            <i key={s.key} className={i < at || at === last ? "is-past" : i > at ? "" : s.wait ? "is-waiting" : "is-now"}>
              {/* The bar is the clock: when it's full, the next card. */}
              <b key={`${at}`} onAnimationEnd={() => move(1)} />
            </i>
          ))}
        </div>
        <div className="wstory__tools">
          <button onClick={toggleSound} aria-label={sound ? "Turn the music off" : "Turn the music on"} title={sound ? "Music off (M)" : "Music on (M)"}>
            <Icon name={sound ? "sound" : "mute"} size={18} />
          </button>
          <button onClick={() => setPaused(!paused)} aria-label={paused ? "Play" : "Pause"}>
            <Icon name={paused ? "play" : "pause"} size={18} />
          </button>
          <button onClick={() => dialog.current?.close()} aria-label="Close">
            <Icon name="close" size={20} />
          </button>
        </div>
        <div className={`wstory__slide wstory__slide--${slide.key}`} key={slide.key} aria-live="polite">
          {slide.body}
        </div>
      </div>
      <button className="wstory__side" onClick={() => move(1)} disabled={at === last} aria-label="Next">
        <Icon name="next" size={22} />
      </button>
    </dialog>
  );
}
