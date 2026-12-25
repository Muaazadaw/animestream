"use client";

import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import type { AnimeInfo } from "@/app/api/anime-info/route";
import { Icon } from "@/components/Menu";
import { getPrefs, setPrefs } from "@/lib/storage";
import { playMusic, type Part } from "@/lib/wrapped-music";
import { amountText, type rankTitles, type Recap, type RecapDay, type recapGenres, type recapRatings, type RecapTitle, type viewerKind } from "@/lib/wrapped";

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
export const heat = (d: RecapDay, r: Recap) => (r.busiest ? Math.ceil((d.minutes / Math.max(96, r.busiest.minutes)) * 4) : 0);
/** "8.5", from 0–100. */
export const outOf10 = (score: number) => String(Math.round(score) / 10);
export const unit = (t: RecapTitle, n = t.n) => (t.manga ? amountText(0, n) : amountText(n, 0));

const still = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Which parts of the music play on which card: it starts small, holds its breath for the guess and calms down at the end. */
const MUSIC: Record<string, Part[]> = {
  open: ["keys"],
  time: ["keys", "beat"],
  guess: ["keys"],
  guessed: ["keys", "beat", "lead"],
  best: ["keys", "beat", "lead"],
  top: ["keys", "beat", "lead"],
  rated: ["keys", "beat", "lead"],
  bold: ["keys"],
  genres: ["keys", "beat"],
  days: ["keys", "beat"],
  ends: ["keys"],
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

/** The most watched (or read) title among three others of its kind, in an order that isn't the ranking. Null when there's nothing to guess. */
function guessFrom(titles: RecapTitle[]) {
  const options = titles.filter((t) => t.manga === titles[0].manga).sort((a, b) => b.n - a.n).slice(0, 4);
  if (options.length < 3 || options[1].n === options[0].n) return null;
  return { most: options[0], options: options.sort((a, b) => a.title.localeCompare(b.title)) };
}

/** Two covers side by side, each with a word above it and a line below. */
function Two({ of }: { of: { label: string; t: RecapTitle; says: string }[] }) {
  return (
    <div className="wstory__two">
      {of.map(({ label, t, says }) => (
        <div key={label}>
          <span>{label}</span>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {t.cover ? <img src={t.cover} alt="" /> : null}
          <strong>{t.title}</strong>
          <span>{says}</span>
        </div>
      ))}
    </div>
  );
}

type Props = {
  r: Recap;
  media: Record<string, AnimeInfo>;
  /** The month's titles by time and rating together, best first. */
  ranked: ReturnType<typeof rankTitles>;
  ratings: ReturnType<typeof recapRatings>;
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
export default function WrappedStory({ onClose, ...props }: Props) {
  // What it opened with: genres and averages that come in late would add cards and move the one being looked at.
  const [{ r, media, ranked, ratings, genres, kind, versus }] = useState(props);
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
  const top = ranked[0];
  const { most, options } = guessFrom(r.titles) ?? {};
  const bestOf = [false, true].map((manga) => ranked.find((t) => t.manga === manga));
  const says = (t: RecapTitle) => `${unit(t)}${t.score ? `, rated ${outOf10(t.score)}` : ""}`;
  const { boldest, acclaimed } = ratings;
  const rated = ratings.rated.slice(0, 5);
  const spent = r.titles.reduce((n, t) => n + t.minutes, 0);
  // The first and the last day with something on, by the title that had most of it.
  const ends = r.days.filter((d) => d.titles.length).map((d) => ({ day: d.day, t: r.titles.find((t) => t.id === d.titles[0].id) }));
  const [first, latest] = [ends[0], ends[ends.length - 1]];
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
    ...(options && most
      ? [
          {
            key: "guess",
            wait: !guess,
            body: (
              <>
                <h2>{guess ? (guess === most.id ? "You know yourself." : "Not quite.") : `Which one did you ${most.manga ? "read" : "watch"} the most?`}</h2>
                <div className={`wstory__guess ${guess ? "is-done" : ""}`}>
                  {options.map((t) => (
                    <button key={t.id} disabled={!!guess} onClick={() => setGuess(t.id)} className={guess ? (t.id === most.id ? "is-right" : t.id === guess ? "is-wrong" : "") : ""}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      {t.cover ? <img src={t.cover} alt="" /> : null}
                      <span>
                        {t.title}
                        {guess ? <b>{unit(t)}</b> : null}
                      </span>
                    </button>
                  ))}
                </div>
              </>
            ),
          },
        ]
      : []),
    ...(bestOf[0] && bestOf[1]
      ? [
          {
            key: "best",
            flood: true,
            body: (
              <>
                <h2>The best of both</h2>
                <Two of={[{ label: "Anime of the month", t: bestOf[0], says: says(bestOf[0]) }, { label: "Manga of the month", t: bestOf[1], says: says(bestOf[1]) }]} />
              </>
            ),
          },
        ]
      : []),
    ...(ranked.length > 1
      ? [
          {
            key: "top",
            body: (
              <>
                <h2>Your top {Math.min(5, ranked.length)}</h2>
                <ol className="wstory__top">
                  {ranked.slice(0, 5).map((t, i, list) => (
                    // Revealed from the last to the first.
                    <li key={t.id} style={{ animationDelay: `${(list.length - 1 - i) * 0.45}s` }}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      {t.cover ? <img src={t.cover} alt="" /> : null}
                      <span>
                        <strong>{t.title}</strong>
                        {says(t)}
                      </span>
                    </li>
                  ))}
                </ol>
              </>
            ),
          },
        ]
      : []),
    ...(rated.length || acclaimed
      ? [
          {
            key: "rated",
            body: rated.length ? (
              <>
                <h2>{rated.length > 1 ? "You rated these highest" : "You rated this one"}</h2>
                <ol className="wstory__top">
                  {rated.map((t, i) => (
                    <li key={t.id} style={{ animationDelay: `${(rated.length - 1 - i) * 0.45}s` }}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      {t.cover ? <img src={t.cover} alt="" /> : null}
                      <span>
                        <strong>{t.title}</strong>
                      </span>
                      <b>{outOf10(t.score)}</b>
                    </li>
                  ))}
                </ol>
                {ratings.rated.length > 2 ? <p>{outOf10(ratings.mean)} on average, over {ratings.rated.length} titles.</p> : null}
              </>
            ) : (
              <>
                <h2>Everyone&apos;s favourite of yours</h2>
                <div className="wstory__one">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {acclaimed!.title.cover ? <img src={acclaimed!.title.cover} alt="" /> : null}
                  <strong>{acclaimed!.title.title}</strong>
                </div>
                <p>People give it {outOf10(acclaimed!.avg)} out of 10. You haven&apos;t rated anything from {name} yet.</p>
              </>
            ),
          },
        ]
      : []),
    ...(boldest
      ? [
          {
            key: "bold",
            body: (
              <>
                <h2>{boldest.by > 0 ? "You saw what others didn't" : "You weren't convinced"}</h2>
                <div className="wstory__one">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {boldest.title.cover ? <img src={boldest.title.cover} alt="" /> : null}
                  <strong>{boldest.title.title}</strong>
                </div>
                <dl className="wstory__versus">
                  <div>
                    <dt>You</dt>
                    <dd>{outOf10(boldest.title.score)}</dd>
                  </div>
                  <div>
                    <dt>Everyone else</dt>
                    <dd>{outOf10(boldest.avg)}</dd>
                  </div>
                </dl>
              </>
            ),
          },
        ]
      : []),
    ...(genres.length > 2
      ? [
          {
            key: "genres",
            body: (
              <>
                <h2>A month of {genres[0].name}</h2>
                <ul className="wstory__genres">
                  {genres.slice(0, 5).map((g, i) => (
                    <li key={g.name}>
                      <span>{g.name}</span>
                      <b>{Math.round((g.n / spent) * 100)}%</b>
                      <i style={{ width: `${(g.n / spent) * 100}%`, animationDelay: `${0.2 + i * 0.15}s` }} />
                    </li>
                  ))}
                </ul>
                <p>Of your time. Most titles count for more than one.</p>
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
    ...(first?.t && latest?.t && first.t.id !== latest.t.id
      ? [
          {
            key: "ends",
            body: (
              <>
                <h2>Where it began, and where you got to</h2>
                <Two of={[{ label: `${name} ${first.day}`, t: first.t, says: says(first.t) }, { label: `${name} ${latest.day}`, t: latest.t, says: says(latest.t) }]} />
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
                  ratings.rated.length > 2 ? ["Your average", outOf10(ratings.mean)] : null,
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
                Title of the month: <b>{top.title}</b>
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
