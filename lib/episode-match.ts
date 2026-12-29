// Which of a database's episodes are this entry's. AniList gives every cour and part an entry of its own that starts at 1;
// other databases keep them in one long season, or split a show elsewhere. So episodes are matched by the day they aired,
// never by their number: SPY x FAMILY Cour 2's sixth is number 18 of season 1 there, and season 2's sixth is another story.

const DAY = 86_400_000;
/** Late-night slots and time zones move a date by a day or so; the episodes before and after are usually a week off. */
const SAME_DAY = 2 * DAY;

/** The middle of a day in Japan, for a date without a time. */
export const midday = (date: string | null | undefined) => Date.parse(`${(date ?? "").slice(0, 10)}T03:00:00Z`);

/** `season` 0 is for specials. */
export type Dated = { season: number; number: number; airDate?: string | null; runtime?: number | null };
export type Entry = {
  /** When its episodes aired, by number, as far as AniList knows. */
  aired: Map<number, number>;
  start: number | null;
  end: number | null;
  /** How many there are (so far). */
  count: number;
  minutes?: number | null;
  /** An OVA or a special. */
  extra?: boolean;
};

function match<E extends Dated>(eps: E[], entry: Entry, strict: boolean): Map<number, E> {
  const time = eps.map((e) => midday(e.airDate));
  const last = entry.count || Math.max(0, ...entry.aired.keys());
  const dates = new Map([...entry.aired].filter(([n]) => n <= last));
  if (entry.start && last && !dates.has(1)) dates.set(1, entry.start);
  if (entry.end && entry.count > 1 && !dates.has(entry.count)) dates.set(entry.count, entry.end);
  const out = new Map<number, E>();

  // A season of the same length that begins with the entry is the entry, even when that database dates every episode a
  // week early (a streaming service that is ahead).
  const lengths = new Map<number, number>();
  for (const e of eps) lengths.set(e.season, (lengths.get(e.season) ?? 0) + 1);
  const own = strict ? -1 : eps.findIndex((e, i) => e.number === 1 && lengths.get(e.season) === entry.count && Math.abs(time[i] - (dates.get(1) ?? NaN)) <= 10 * DAY);
  if (own >= 0) {
    for (let n = 1; n <= last; n++) out.set(n, eps[own + n - 1]);
    return out;
  }

  // Otherwise the place in the list where the entry's first episode makes the most dates agree. Then again for what is
  // left: a recap that only one side counts moves everything after it by one.
  for (let round = 0; round < 6; round++) {
    let best = { at: 0, same: 0, other: 0, off: 0 };
    for (let at = 1 - last; at < eps.length; at++) {
      const f = { at, same: 0, other: 0, off: 0 };
      for (const [n, date] of dates) {
        const gap = out.has(n) ? NaN : Math.abs(time[at + n - 1] - date);
        if (gap <= SAME_DAY) (f.same++, (f.off += gap));
        else if (gap > SAME_DAY) f.other++;
      }
      if (f.same > best.same || (f.same && f.same === best.same && (f.other - best.other || f.off - best.off) < 0)) best = f;
    }
    if (!best.same) break;
    // Those AniList has no date for go along with the others when all of them agree.
    const along = round === 0 && !best.other && (!strict || best.same > 1);
    for (let n = 1; n <= last; n++) {
      const i = best.at + n - 1;
      if (!eps[i] || out.has(n)) continue;
      const gap = Math.abs(time[i] - (dates.get(n) ?? NaN));
      if (gap <= SAME_DAY || (Number.isNaN(gap) && along)) out.set(n, eps[i]);
    }
  }
  // A date or two in common is chance.
  const known = time.filter(Number.isFinite);
  const comparable = [...dates].filter(([, d]) => d >= Math.min(...known) - SAME_DAY && d <= Math.max(...known) + SAME_DAY);
  return comparable.filter(([n]) => out.has(n)).length * 2 >= comparable.length ? out : new Map();
}

/** The entry's episodes by number, out of all of a show's. When in doubt none: no name is better than another episode's. */
export function lineUp<E extends Dated>(all: E[], entry: Entry): Map<number, E> {
  const sorted = all.filter((e) => e.number > 0).sort((a, b) => a.season - b.season || a.number - b.number);
  const main = sorted.filter((e) => e.season > 0);
  let found: Map<number, E>;
  if (entry.extra) {
    found = match(sorted.filter((e) => e.season === 0), entry, true);
    // It may be a series of its own there. But one that merely came out in the week of an ordinary episode isn't that episode.
    if (!found.size && main.length === entry.count) found = match(main, entry, false);
  } else found = match(main, entry, false);
  // Shorts that air beside a show are often filed under it: a three-minute episode isn't the half-hour one of that day.
  const lengths = [...found.values()].flatMap((e) => e.runtime || []).sort((a, b) => a - b);
  const usual = lengths[lengths.length >> 1];
  return usual && entry.minutes && Math.max(usual / entry.minutes, entry.minutes / usual) > 2.2 ? new Map() : found;
}

/**
 * A list that is kept per entry already (ani.zip's): by its own numbers, except where the dates say otherwise. It may
 * leave out an "episode 0" that AniList counts as the first, or be another part's list altogether.
 */
export function lineUpOwn<E extends Dated>(list: E[], entry: Entry): Map<number, E> {
  const found = lineUp(list, { ...entry, extra: false });
  const first = midday(list.find((e) => e.number === 1)?.airDate);
  const off = [...found].some(([n, e]) => e.number !== n) || Math.abs(first - (entry.aired.get(1) ?? entry.start ?? NaN)) > 10 * DAY;
  if (off) return found;
  for (const e of list) if (!found.has(e.number) && !(entry.aired.has(e.number) && e.airDate)) found.set(e.number, e);
  return found;
}

/**
 * AniList's dates and the databases' can drift apart after a break or a double premiere: SAKAMOTO DAYS Part 2 has its
 * first two on one day on AniList and every later one a week early, so each would get the name of the one before. A list
 * kept for this very entry with the databases' dates (ani.zip's), whole and beginning on the same day, settles it.
 */
export function withDatesOf(list: Dated[], entry: Entry): Entry {
  const dates = new Map(list.map((e) => [e.number, midday(e.airDate)] as const).filter(([, d]) => Number.isFinite(d)));
  const near = (n: number) => Math.abs((entry.aired.get(n) ?? NaN) - (dates.get(n) ?? NaN)) <= SAME_DAY;
  if (dates.size !== entry.count || !near(1)) return entry;
  return { ...entry, aired: new Map([...dates].map(([n, d]) => [n, near(n) ? entry.aired.get(n)! : d])) };
}

/**
 * AniList's own list of a streaming site's episodes ("Episode 14 - Disarm the Time Bomb"), by the entry's numbers.
 * That site may count on from the part before, or list the whole show, so its numbers are used only when they add up.
 */
export function ownNumbers<T extends { title: string }>(list: T[], count: number): Map<number, T> {
  const found = list.flatMap((item) => {
    const m = /^Episode\s+(\d+)\s*[-:]\s*(.+)$/i.exec(item.title);
    return m ? [{ n: Number(m[1]), item: { ...item, title: m[2] } }] : [];
  });
  const first = Math.min(...found.map((f) => f.n));
  const span = Math.max(...found.map((f) => f.n)) - first + 1;
  const before = first === 1 && (!count || span <= count) ? 0 : span === count ? first - 1 : null;
  return new Map(before === null ? [] : found.map((f) => [f.n - before, f.item]));
}
