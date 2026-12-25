"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import type { AnimeInfo } from "@/app/api/anime-info/route";
import { Icon } from "@/components/Menu";
import WrappedStory, { heat, hourText, monthName, outOf10, timeText, unit } from "@/components/WrappedStory";
import { fetchAnimeInfo } from "@/lib/notifications";
import { isManga, type LibraryState } from "@/lib/state";
import { exportState, getPrefs, monthKey, setPrefs, STORAGE_EVENT } from "@/lib/storage";
import { amountText, finishedIn, monthRecap, playsByMonth, rankTitles, recapGenres, recapMonths, recapRatings, viewerKind, type Recap, type RecapTitle } from "@/lib/wrapped";

const hrefOf = (id: string, manga: boolean) => (/^\d+$/.test(id) ? `/${manga ? "manga" : "anime"}/${id}` : `/manga/${id}`);
const monthBefore = (key: string) => {
  const [y, m] = key.split("-").map(Number);
  return monthKey(new Date(y, m - 2));
};

function Cover({ src }: { src: string | null }) {
  // eslint-disable-next-line @next/next/no-img-element
  return src ? <img className="wrap__cover" src={src} alt="" loading="lazy" /> : <span className="wrap__cover" />;
}

export default function WrappedPage() {
  const [state, setState] = useState<LibraryState | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  /** The month whose story should start by itself: the one that just ended, on the first visit after it did. */
  const [intro, setIntro] = useState<string | null>(null);

  useEffect(() => {
    const update = () => setState(exportState());
    update();
    window.addEventListener(STORAGE_EVENT, update);
    const asked = new URLSearchParams(window.location.search).get("m");
    const last = monthBefore(monthKey());
    setPicked(asked);
    if ((!asked || asked === last) && getPrefs().wrappedPlayed !== last) setIntro(last);
    return () => window.removeEventListener(STORAGE_EVENT, update);
  }, []);

  const plays = useMemo(() => (state ? playsByMonth(state, getPrefs().syncThreshold) : {}), [state]);
  /** Every month with something in it (and this one), oldest first, with how much. */
  const months = useMemo(() => {
    if (!state) return [];
    return [...new Set([monthKey(), ...recapMonths(state, plays)])].sort().map((key) => {
      const r = monthRecap(state, key, plays);
      return { key, e: r.episodes, c: r.chapters, time: r.time };
    });
  }, [state, plays]);

  // The month in the link, else the last full month if it has anything, else this one.
  const month = useMemo(() => {
    if (picked && /^\d{4}-(0[1-9]|1[0-2])$/.test(picked)) return picked;
    const last = monthBefore(monthKey());
    return months.some((m) => m.key === last && m.e + m.c) || (state && finishedIn(state, last).length) ? last : monthKey();
  }, [picked, months, state]);
  const before = monthBefore(month);

  // Banners, genres, scores and episode lengths of the month's titles (and lengths for the month before, to compare hours).
  const idsKey = useMemo(() => {
    if (!state) return "";
    const ids = [...monthRecap(state, month, plays).titles.slice(0, 60), ...finishedIn(state, before)].map((t) => Number(t.id));
    return [...new Set(ids)].filter(Number.isInteger).sort((a, b) => a - b).join(",");
  }, [state, month, before, plays]);
  const [media, setMedia] = useState<Record<string, AnimeInfo>>({});
  /** The titles that question has been answered for (or failed): the type waits for it, so it doesn't change under your eyes. */
  const [answered, setAnswered] = useState("");
  useEffect(() => {
    if (!idsKey) return;
    let cancelled = false;
    fetchAnimeInfo(idsKey.split(",").map(Number))
      .then((r) => !cancelled && setMedia(r.media))
      .catch(() => {})
      .finally(() => !cancelled && setAnswered(idsKey));
    return () => {
      cancelled = true;
    };
  }, [idsKey]);

  const recaps = useMemo(() => {
    if (!state) return null;
    const lengths = Object.fromEntries(Object.values(media).map((m) => [m.id, m.duration ?? 0]));
    return { r: monthRecap(state, month, plays, lengths), prev: monthRecap(state, before, plays, lengths) };
  }, [state, month, before, plays, media]);

  const play = () => {
    if (month === monthBefore(monthKey())) setPrefs({ wrappedPlayed: month });
    setIntro(null);
    setPlaying(true);
  };
  const empty = !recaps?.r.titles.length && !recaps?.r.finished.length;
  const due = !!recaps && !empty && intro === month;
  const ready = answered === idsKey;
  useEffect(() => {
    if (!due) return;
    // Its genres and averages first, but not for long.
    const t = setTimeout(play, ready ? 0 : 4000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [due, ready]);

  if (!recaps) return <div className="wrap" />;
  const { r, prev } = recaps;
  const soFar = month === monthKey();
  const average = (id: string) => media[id]?.averageScore;
  const ranked = rankTitles(r.titles, average);
  const ratings = recapRatings(r, average);
  const top = ranked[0];
  const banner = ranked.slice(0, 5).map((t) => media[t.id]?.bannerImage).find(Boolean) ?? null;
  const genres = recapGenres(r.titles, (id) => media[id]?.genres).slice(0, 6);
  const kind = viewerKind(r, genres);
  // Only against a month Wrapped counted itself, and a running month is never told it's behind.
  const more = r.minutes - prev.minutes;
  const versus =
    state?.activity?.[before] && Math.abs(more) >= 60 && (!soFar || more > 0) ? `${timeText(Math.abs(more))} ${more > 0 ? "more" : "less"} than in ${monthName(before, false)}` : null;
  // A month picked here never starts by itself.
  const go = (m: string) => (setIntro(null), setPicked(m), window.history.replaceState(null, "", `/wrapped?m=${m}`));

  return (
    <div className="wrap">
      <section className="wrap__stage">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {banner || top?.cover ? <img key={banner ?? top.cover} className={`wrap__art ${banner ? "" : "is-cover"}`} src={(banner ?? top.cover)!} alt="" /> : null}
        <div className="container wrap__lead">
          <h1>
            {monthName(month)}
            {soFar ? <span> so far</span> : null}
          </h1>
          {empty ? (
            <p className="wrap__say">
              Nothing here yet. Episodes you finish and chapters you read are added as you go, and a new Wrapped is ready on the first of every month.
            </p>
          ) : (
            <>
              <p className="wrap__say">
                {r.episodes ? (
                  <>
                    You watched <b>{amountText(r.episodes, 0)}</b>, <b>{timeText(r.minutes)}</b> of anime
                  </>
                ) : null}
                {r.episodes && r.chapters ? ", and read " : r.chapters ? "You read " : null}
                {r.chapters ? <b>{amountText(0, r.chapters)}</b> : null}
                {!r.episodes && !r.chapters ? (
                  <>
                    You finished <b>{r.finished.length === 1 ? "1 title" : `${r.finished.length} titles`}</b>
                  </>
                ) : null}
                .
              </p>
              {versus ? <p className="wrap__versus">{versus}</p> : null}
              <button className="btn btn--primary wrap__play" onClick={play}>
                <Icon name="play" size={16} /> Play your month
              </button>
            </>
          )}
        </div>
      </section>

      <div className="container wrap__page">
        {months.length > 1 ? <Months months={months} month={month} onPick={go} /> : null}

        {empty ? null : (
          <>
            <dl className="wrap__facts">
              <div className={`wrap__kind ${ready ? "" : "is-waiting"}`}>
                <dt>Your type</dt>
                <dd>
                  <Icon name={kind.icon} size={22} /> {kind.name}
                </dd>
                <dd className="wrap__why">{kind.why}</dd>
              </div>
              {r.active ? (
                <>
                  <div>
                    <dt>Longest streak</dt>
                    <dd>{r.streak.days === 1 ? "1 day" : `${r.streak.days} days`}</dd>
                  </div>
                  <div>
                    <dt>Days with something on</dt>
                    <dd>
                      {r.active} of {soFar ? new Date().getDate() : r.days.length}
                    </dd>
                  </div>
                </>
              ) : null}
              {r.finished.length ? (
                <div>
                  <dt>Titles finished</dt>
                  <dd>{r.finished.length}</dd>
                </div>
              ) : null}
              {ratings.rated.length ? (
                <div>
                  <dt>Your average rating</dt>
                  <dd>{outOf10(ratings.mean)}</dd>
                </div>
              ) : null}
            </dl>

            <Top key={`t${month}`} titles={ranked} media={media} />
            <Ratings key={`r${month}`} ratings={ratings} name={monthName(month, false)} />
            <Days key={`d${month}`} r={r} />
            <div className="wrap__pair">
              {genres.length ? <Genres key={`g${month}`} genres={genres} all={r.titles.reduce((n, t) => n + t.minutes, 0)} /> : null}
              {r.hours.some(Boolean) ? <Hours key={`h${month}`} hours={r.hours} /> : null}
            </div>
            <Finished r={r} />
          </>
        )}
      </div>

      {playing ? <WrappedStory r={r} media={media} ranked={ranked} ratings={ratings} genres={genres} kind={kind} versus={versus} onClose={() => setPlaying(false)} /> : null}
    </div>
  );
}

/** Every month as a bar: how much time there was in it, and the way to move between them. */
function Months({ months, month, onPick }: { months: { key: string; e: number; c: number; time: number }[]; month: string; onPick: (m: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const max = Math.max(1, ...months.map((m) => m.time));
  useEffect(() => {
    const row = ref.current;
    const on = row?.querySelector<HTMLElement>(".is-active");
    if (row && on) row.scrollLeft = on.offsetLeft - (row.clientWidth - on.offsetWidth) / 2;
  }, [month, months.length]);
  return (
    <nav className="wrap__months" ref={ref} aria-label="Months">
      {months.map((m) => (
        <button
          key={m.key}
          className={m.key === month ? "is-active" : ""}
          aria-current={m.key === month || undefined}
          aria-label={`${monthName(m.key)}: ${amountText(m.e, m.c)}`}
          title={amountText(m.e, m.c)}
          onClick={() => onPick(m.key)}
        >
          <i style={{ height: `${(m.time / max) * 100}%` }} />
          <span>
            {monthName(m.key, false).slice(0, 3)}
            {m.key.endsWith("-01") || m === months[0] ? ` ’${m.key.slice(2, 4)}` : ""}
          </span>
        </button>
      ))}
    </nav>
  );
}

/** The month as a calendar, darker to brighter by how much was finished; a day opens what it was. */
function Days({ r }: { r: Recap }) {
  const [open, setOpen] = useState(r.busiest?.day ?? r.days.find((d) => d.finished.length)?.day ?? 0);
  if (!open) return null;
  const [y, m] = r.month.split("-").map(Number);
  // A title finished on the list without any progress is only in `finished`.
  const names = new Map<string, RecapTitle>([...r.finished.map((l) => ({ id: String(l.id), n: 0, title: l.title, cover: l.cover, manga: isManga(l), minutes: 0, score: l.score })), ...r.titles].map((t) => [t.id, t]));
  const day = r.days[open - 1];
  const rows = [...new Set([...day.titles.map((t) => t.id), ...day.finished])].map((id) => ({ t: names.get(id), n: day.titles.find((x) => x.id === id)?.n ?? 0, done: day.finished.includes(id) }));
  return (
    <section>
      <h2>Your days</h2>
      <div className="wrap__days">
        <div>
          <div className="wrap__week" aria-hidden>
            {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
              <span key={d}>{d}</span>
            ))}
          </div>
          <div className="wrap__cal">
            {r.days.map((d) => (
              <button
                key={d.day}
                style={d.day === 1 ? { gridColumnStart: ((new Date(y, m - 1, 1).getDay() + 6) % 7) + 1 } : undefined}
                data-heat={heat(d, r)}
                className={d.day === open ? "is-active" : ""}
                aria-pressed={d.day === open}
                disabled={new Date(y, m - 1, d.day) > new Date()}
                aria-label={`${monthName(r.month, false)} ${d.day}: ${amountText(d.e, d.c)}${d.finished.length ? `, ${d.finished.length} finished` : ""}`}
                onClick={() => setOpen(d.day)}
              >
                {d.day}
                {d.finished.length ? <Icon name="check" size={11} /> : null}
              </button>
            ))}
          </div>
          <div className="wrap__scale" aria-hidden>
            Less {[0, 1, 2, 3, 4].map((h) => <i key={h} data-heat={h} />)} More
            <span>
              <Icon name="check" size={11} /> finished a title
            </span>
          </div>
        </div>
        <div className="wrap__day" aria-live="polite">
          <h3>{new Date(y, m - 1, open).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}</h3>
          <p>{day.e + day.c ? amountText(day.e, day.c) : rows.length ? "Finished on your list" : "A day off"}</p>
          <ul key={open}>
            {rows.map(({ t, n, done }) =>
              t ? (
                <li key={t.id}>
                  <Link href={hrefOf(t.id, t.manga)}>
                    <Cover src={t.cover} />
                    <span>
                      <strong>{t.title}</strong>
                      {[n ? unit(t, n) : null, done ? "finished it" : null].filter(Boolean).join(", ")}
                    </span>
                  </Link>
                </li>
              ) : null,
            )}
          </ul>
        </div>
      </div>
    </section>
  );
}

const KINDS = { all: "All", anime: "Anime", manga: "Manga" };

/** The month's titles by time and rating together, the first with its art. */
function Top({ titles, media }: { titles: ReturnType<typeof rankTitles>; media: Record<string, AnimeInfo> }) {
  const [all, setAll] = useState(false);
  const [kind, setKind] = useState<keyof typeof KINDS>("all");
  const both = titles.some((t) => t.manga) && titles.some((t) => !t.manga);
  const [first, ...rest] = titles.filter((t) => kind === "all" || t.manga === (kind === "manga"));
  if (!first) return null;
  const art = media[first.id]?.bannerImage;
  return (
    <section>
      <div className="wrap__head">
        <h2>Your top titles</h2>
        {both ? (
          <div className="wrap__kinds" role="group" aria-label="Show">
            {(Object.keys(KINDS) as (keyof typeof KINDS)[]).map((k) => (
              <button key={k} aria-pressed={k === kind} onClick={() => setKind(k)}>
                {KINDS[k]}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      <p className="wrap__how">The time you gave them and how good they were count the same.</p>
      <ol className="wrap__top" key={kind}>
        <li className="wrap__first">
          <Link href={hrefOf(first.id, first.manga)}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {art ? <img className="wrap__firstart" src={art} alt="" loading="lazy" /> : null}
            <Cover src={first.cover} />
            <span>
              <strong>{first.title}</strong>
              {unit(first)}
              {first.score ? `, rated ${outOf10(first.score)}` : ""}
            </span>
          </Link>
        </li>
        {(all ? rest : rest.slice(0, 4)).map((t, i) => (
          <li key={t.id}>
            <Link href={hrefOf(t.id, t.manga)}>
              <span className="wrap__rank">{i + 2}</span>
              <Cover src={t.cover} />
              <span>
                <strong>{t.title}</strong>
                <i className="wrap__bar" style={{ width: `${Math.max(2, (t.points / first.points) * 100)}%` }} />
              </span>
              <span className="wrap__n">
                {unit(t)}
                {t.score ? <b>rated {outOf10(t.score)}</b> : null}
              </span>
            </Link>
          </li>
        ))}
      </ol>
      {rest.length > 4 ? (
        <button className="btn btn--sm wrap__more" onClick={() => setAll(!all)}>
          {all ? "Show the top 5" : `Show all ${rest.length + 1}`}
        </button>
      ) : null}
    </section>
  );
}

/** The month's ratings: the best ones, how they spread from 1 to 10, and how they compare with everyone else's. */
function Ratings({ ratings, name }: { ratings: ReturnType<typeof recapRatings>; name: string }) {
  const { rated, mean, spread, above, boldest, acclaimed } = ratings;
  if (!rated.length && !acclaimed) return null;
  const max = Math.max(...spread);
  return (
    <section>
      <h2>Your ratings</h2>
      {rated.length ? (
        <div className="wrap__pair">
          <ol className="wrap__top">
            {rated.slice(0, 5).map((t) => (
              <li key={t.id}>
                <Link href={hrefOf(t.id, t.manga)}>
                  <Cover src={t.cover} />
                  <span>
                    <strong>{t.title}</strong>
                    {t.n ? unit(t) : "Finished"}
                  </span>
                  <b className="wrap__score">{outOf10(t.score)}</b>
                </Link>
              </li>
            ))}
          </ol>
          <div>
            <p className="wrap__mean">
              <b>{outOf10(mean)}</b> on average
              {above !== null && Math.abs(above) >= 2 ? `, ${outOf10(Math.abs(above))} ${above > 0 ? "kinder" : "stricter"} than everyone else` : ""}
            </p>
            <div className="wrap__spread" role="img" aria-label={spread.flatMap((n, i) => (n ? [`${n} rated ${i + 1}`] : [])).join(", ")}>
              {spread.map((n, i) => (
                <span key={i} className={n ? "" : "is-none"}>
                  {n || ""}
                  {/* 52px: the count above and the rating below. */}
                  <i style={{ height: `calc((100% - 52px) * ${n / max})` }} />
                  <em>{i + 1}</em>
                </span>
              ))}
            </div>
            {boldest ? (
              <p className="wrap__note">
                You {boldest.by > 0 ? "liked" : "were harder on"} <b>{boldest.title.title}</b> {boldest.by > 0 ? "more than most" : "than most"}: {outOf10(boldest.title.score)} from you, {outOf10(boldest.avg)} from everyone else.
              </p>
            ) : null}
          </div>
        </div>
      ) : (
        <p className="wrap__how">
          Rate something from {name} and your best ones show up here. Everyone else&apos;s favourite of yours is <b>{acclaimed!.title.title}</b>, at {outOf10(acclaimed!.avg)}.
        </p>
      )}
    </section>
  );
}

/** Each genre's share of the month's time; a title counts for all of its genres. */
function Genres({ genres, all }: { genres: ReturnType<typeof recapGenres>; all: number }) {
  const [open, setOpen] = useState(genres[0].name);
  return (
    <section>
      <h2>Your genres</h2>
      <ul className="wrap__genres">
        {genres.map((g) => (
          <li key={g.name}>
            <button aria-expanded={g.name === open} onClick={() => setOpen(g.name === open ? "" : g.name)}>
              <span>{g.name}</span>
              <span className="wrap__track">
                <i className="wrap__bar" style={{ width: `${Math.max(2, (g.n / all) * 100)}%` }} />
              </span>
              <span className="wrap__n">{Math.round((g.n / all) * 100)}%</span>
            </button>
            {g.name === open ? (
              <div className="wrap__from">
                {g.titles.slice(0, 8).map((t) => (
                  <Link key={t.id} href={hrefOf(t.id, t.manga)} title={`${t.title}: ${unit(t)}`} aria-label={`${t.title}: ${unit(t)}`}>
                    <Cover src={t.cover} />
                  </Link>
                ))}
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Episodes by the hour they were finished in. */
function Hours({ hours }: { hours: number[] }) {
  const max = Math.max(...hours);
  const peak = hours.indexOf(max);
  const [at, setAt] = useState(peak);
  return (
    <section>
      <h2>When you watch</h2>
      <p className="wrap__peak" aria-live="polite">
        <b>{hourText(at)}</b> {at === peak ? "is your hour, with " : ""}
        {hours[at] ? amountText(hours[at], 0) : "no episodes"}
      </p>
      <div className="wrap__hours" onPointerLeave={() => setAt(peak)}>
        {hours.map((n, h) => (
          <button
            key={h}
            className={h === at ? "is-active" : ""}
            aria-label={`${hourText(h)}: ${n ? amountText(n, 0) : "no episodes"}`}
            onPointerEnter={() => setAt(h)}
            onFocus={() => setAt(h)}
            onClick={() => setAt(h)}
          >
            <i style={{ height: `${(n / max) * 100}%` }} />
          </button>
        ))}
      </div>
      <div className="wrap__clock" aria-hidden>
        {[0, 6, 12, 18].map((h) => (
          <span key={h}>{hourText(h)}</span>
        ))}
      </div>
    </section>
  );
}

function Finished({ r }: { r: Recap }) {
  if (!r.finished.length) return null;
  const list = [...r.finished].sort((a, b) => b.score - a.score);
  return (
    <section>
      <h2>Finished</h2>
      <div className="wrap__done">
        {list.map((l) => (
          <Link key={l.id} href={hrefOf(String(l.id), isManga(l))}>
            <Cover src={l.cover} />
            <strong>{l.title}</strong>
            <span>{l.score ? `You gave it ${l.score / 10}` : "Not rated"}</span>
          </Link>
        ))}
      </div>
    </section>
  );
}
