"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import type { AnimeInfo } from "@/app/api/anime-info/route";
import { Icon } from "@/components/Menu";
import WrappedStory, { heat, hourText, monthName, timeText } from "@/components/WrappedStory";
import { fetchAnimeInfo } from "@/lib/notifications";
import { isManga, type LibraryState } from "@/lib/state";
import { exportState, getPrefs, monthKey, STORAGE_EVENT } from "@/lib/storage";
import { amountText, finishedIn, monthRecap, playsByMonth, recapGenres, recapMonths, viewerKind, type Recap, type RecapTitle } from "@/lib/wrapped";

const hrefOf = (id: string, manga: boolean) => (/^\d+$/.test(id) ? `/${manga ? "manga" : "anime"}/${id}` : `/manga/${id}`);
const unit = (t: RecapTitle, n = t.n) => (t.manga ? amountText(0, n) : amountText(n, 0));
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

  useEffect(() => {
    const update = () => setState(exportState());
    update();
    window.addEventListener(STORAGE_EVENT, update);
    setPicked(new URLSearchParams(window.location.search).get("m"));
    return () => window.removeEventListener(STORAGE_EVENT, update);
  }, []);

  const plays = useMemo(() => (state ? playsByMonth(state, getPrefs().syncThreshold) : {}), [state]);
  /** Every month with something in it (and this one), oldest first, with how much. */
  const months = useMemo(() => {
    if (!state) return [];
    return [...new Set([monthKey(), ...recapMonths(state, plays)])].sort().map((key) => {
      const r = monthRecap(state, key, plays);
      return { key, e: r.episodes, c: r.chapters };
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

  if (!recaps) return <div className="wrap" />;
  const { r, prev } = recaps;
  const soFar = month === monthKey();
  const empty = !r.titles.length && !r.finished.length;
  const top = r.titles[0];
  const banner = r.titles.slice(0, 5).map((t) => media[t.id]?.bannerImage).find(Boolean) ?? null;
  const genres = recapGenres(r.titles, (id) => media[id]?.genres).slice(0, 6);
  const kind = viewerKind(r, genres);
  // Only against a month Wrapped counted itself, and a running month is never told it's behind.
  const more = r.minutes - prev.minutes;
  const versus =
    state?.activity?.[before] && Math.abs(more) >= 60 && (!soFar || more > 0) ? `${timeText(Math.abs(more))} ${more > 0 ? "more" : "less"} than in ${monthName(before, false)}` : null;
  const go = (m: string) => (setPicked(m), window.history.replaceState(null, "", `/wrapped?m=${m}`));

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
              <button className="btn btn--primary wrap__play" onClick={() => setPlaying(true)}>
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
              <div className={`wrap__kind ${answered === idsKey ? "" : "is-waiting"}`}>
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
            </dl>

            <Days key={`d${month}`} r={r} />
            <Top key={`t${month}`} titles={r.titles} media={media} />
            <div className="wrap__pair">
              {genres.length ? <Genres key={`g${month}`} genres={genres} all={r.titles.reduce((n, t) => n + t.n, 0)} /> : null}
              {r.hours.some(Boolean) ? <Hours key={`h${month}`} hours={r.hours} /> : null}
            </div>
            <Finished r={r} media={media} />
          </>
        )}
      </div>

      {playing ? <WrappedStory r={r} media={media} genres={genres} kind={kind} versus={versus} onClose={() => setPlaying(false)} /> : null}
    </div>
  );
}

/** Every month as a bar: how much there was, and the way to move between them. */
function Months({ months, month, onPick }: { months: { key: string; e: number; c: number }[]; month: string; onPick: (m: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const max = Math.max(1, ...months.map((m) => m.e + m.c));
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
          <i style={{ height: `${((m.e + m.c) / max) * 100}%` }} />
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
  const names = new Map<string, RecapTitle>([...r.finished.map((l) => ({ id: String(l.id), n: 0, title: l.title, cover: l.cover, manga: isManga(l) })), ...r.titles].map((t) => [t.id, t]));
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

/** The month's titles by how much of each, the first with its art. */
function Top({ titles, media }: { titles: RecapTitle[]; media: Record<string, AnimeInfo> }) {
  const [all, setAll] = useState(false);
  const [first, ...rest] = titles;
  if (!first) return null;
  const art = media[first.id]?.bannerImage;
  return (
    <section>
      <h2>Most of your month</h2>
      <ol className="wrap__top">
        <li className="wrap__first">
          <Link href={hrefOf(first.id, first.manga)}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {art ? <img className="wrap__firstart" src={art} alt="" loading="lazy" /> : null}
            <Cover src={first.cover} />
            <span>
              <strong>{first.title}</strong>
              {unit(first)}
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
                <i className="wrap__bar" style={{ width: `${Math.max(2, (t.n / first.n) * 100)}%` }} />
              </span>
              <span className="wrap__n">{unit(t)}</span>
            </Link>
          </li>
        ))}
      </ol>
      {rest.length > 4 ? (
        <button className="btn btn--sm wrap__more" onClick={() => setAll(!all)}>
          {all ? "Show the top 5" : `Show all ${titles.length}`}
        </button>
      ) : null}
    </section>
  );
}

/** Each genre's share of the month's episodes and chapters; a title counts for all of its genres. */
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

function Finished({ r, media }: { r: Recap; media: Record<string, AnimeInfo> }) {
  if (!r.finished.length) return null;
  const list = [...r.finished].sort((a, b) => b.score - a.score);
  // The title you and AniList's average disagree on most.
  const gap = list
    .flatMap((l) => {
      const avg = media[l.id]?.averageScore;
      return l.score && avg ? [{ l, avg, by: l.score - avg }] : [];
    })
    .sort((a, b) => Math.abs(b.by) - Math.abs(a.by))[0];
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
      {gap && Math.abs(gap.by) >= 10 ? (
        <p className="wrap__note">
          You {gap.by > 0 ? "liked" : "were harder on"} <b>{gap.l.title}</b> {gap.by > 0 ? "more than most" : "than most"}: {gap.l.score / 10} from you, {(gap.avg / 10).toFixed(1)} on average.
        </p>
      ) : null}
    </section>
  );
}
