import { isManga, type LibraryState, type ListEntry } from "./state";

// The maths behind Mayoi Wrapped: one month of a library as numbers. Three things feed it:
// - activity: episodes and chapters counted as they happen (exact, but only since Wrapped exists);
// - positions: when each watched episode was last played, which reaches back further (anime only);
// - list entries completed that month, for titles followed elsewhere and synced from AniList.
// Where two of them know about the same thing the larger number counts, never the sum.

/** About how long a chapter takes to read. Chapters and episodes are compared by time, or a manga would always beat a show. */
export const CHAPTER_MINUTES = 5;

/** `minutes`: the time it took. `score`: your own rating, 0–100 (0: none). */
export type RecapTitle = { id: string; n: number; title: string; cover: string | null; manga: boolean; minutes: number; score: number };
export type RecapDay = { day: number; e: number; c: number; minutes: number; titles: { id: string; n: number }[]; finished: string[] };
export type Recap = {
  month: string;
  episodes: number;
  chapters: number;
  /** Of the episodes. */
  minutes: number;
  /** Minutes of everything, reading too. */
  time: number;
  /** Everything watched or read, most time first. */
  titles: RecapTitle[];
  finished: ListEntry[];
  /** One per day of the month. */
  days: RecapDay[];
  /** Episodes by the hour they were finished in, 0–23. */
  hours: number[];
  /** The longest run of days in a row with something in it. */
  streak: { days: number; from: number };
  busiest: RecapDay | null;
  active: number;
};

type Play = { id: string; at: Date; minutes: number };

const two = (n: number) => String(n).padStart(2, "0");
const monthOf = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}`;
const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);

/** Every watched episode with the time it was last played, by month. `watched` is the share that counts (0–1). */
export function playsByMonth(s: LibraryState, watched: number): Record<string, Play[]> {
  const out: Record<string, Play[]> = {};
  for (const [key, p] of Object.entries(s.positions)) {
    if (!p.u || !p.d || p.t / p.d < watched) continue;
    const at = new Date(p.u);
    (out[monthOf(at)] ??= []).push({ id: key.slice(0, key.lastIndexOf(":")), at, minutes: p.d / 60 });
  }
  return out;
}

export function finishedIn(s: LibraryState, month: string): ListEntry[] {
  return Object.values(s.lists).filter((l) => l.status === "COMPLETED" && l.completedAt?.startsWith(month));
}

/** Months with anything in them, newest first. */
export function recapMonths(s: LibraryState, plays: Record<string, Play[]>): string[] {
  const all = new Set([...Object.keys(s.activity ?? {}), ...Object.keys(plays)]);
  for (const l of Object.values(s.lists)) if (l.status === "COMPLETED" && /^\d{4}-\d{2}/.test(l.completedAt ?? "")) all.add(l.completedAt!.slice(0, 7));
  return [...all].sort().reverse();
}

/** `lengths`: minutes per episode by AniList id, for shows that were never played here (24 when unknown). */
export function monthRecap(s: LibraryState, month: string, plays: Record<string, Play[]>, lengths: Record<string, number> = {}): Recap {
  const counted = s.activity?.[month];
  const played = plays[month] ?? [];
  const finished = finishedIn(s, month);

  const known: Record<string, { title: string; cover: string | null; manga: boolean }> = {};
  for (const x of [...s.history, ...Object.values(s.lists)]) known[x.id] = { title: x.title, cover: x.cover, manga: isManga(x) };
  for (const [id, t] of Object.entries(counted?.top ?? {})) known[id] = { title: t.title, cover: t.cover, manga: !!t.manga };

  // How much of each title.
  const amount: Record<string, number> = {};
  const atLeast = (id: string, n: number) => (amount[id] = Math.max(amount[id] ?? 0, n));
  const playedOf: Record<string, Play[]> = {};
  for (const p of played) (playedOf[p.id] ??= []).push(p);
  for (const [id, t] of Object.entries(counted?.top ?? {})) atLeast(id, t.n);
  for (const [id, list] of Object.entries(playedOf)) atLeast(id, list.length);
  const elsewhere = finished.filter((l) => !(String(l.id) in (counted?.top ?? {})));
  for (const l of elsewhere) atLeast(String(l.id), l.progress || (isManga(l) ? 0 : l.episodes || 0));

  const length = (id: string) => (playedOf[id] ? sum(playedOf[id].map((p) => p.minutes)) / playedOf[id].length : lengths[id] || 24);
  const timeOf = (id: string, n: number) => n * (known[id]?.manga ? CHAPTER_MINUTES : length(id));
  const titles = Object.entries(amount)
    .filter(([id, n]) => n > 0 && known[id])
    .map(([id, n]) => ({ id, n, ...known[id], minutes: timeOf(id, n), score: s.lists[id]?.score ?? 0 }))
    .sort((a, b) => b.minutes - a.minutes || b.n - a.n);
  const extra = new Set(elsewhere.map((l) => String(l.id)));
  // The counted totals also hold titles past the 30 that are kept by name, so they can be the larger ones.
  const total = (manga: boolean, base: number, value: (t: RecapTitle) => number) => {
    const of = titles.filter((t) => t.manga === manga);
    return Math.max(sum(of.map(value)), base + sum(of.filter((t) => extra.has(t.id)).map(value)));
  };

  // Day by day. Days are counted since `since`; before that, episode positions stand in for them.
  const since = Object.entries(s.activity ?? {})
    .flatMap(([m, a]) => Object.keys(a.days ?? {}).map((d) => `${m}-${d}`))
    .sort()[0];
  const [y, m] = month.split("-").map(Number);
  const hours = Array<number>(24).fill(0);
  const perDay = Array.from({ length: new Date(y, m, 0).getDate() }, (_, i) => ({ ...counted?.days?.[two(i + 1)] }) as Record<string, number>);
  const fromPlays = perDay.map(() => ({}) as Record<string, number>);
  for (const p of played) {
    hours[p.at.getHours()]++;
    const day = p.at.getDate();
    if (!since || `${month}-${two(day)}` <= since) fromPlays[day - 1][p.id] = (fromPlays[day - 1][p.id] ?? 0) + 1;
  }
  const days = perDay.map((of, i): RecapDay => {
    for (const [id, n] of Object.entries(fromPlays[i])) of[id] = Math.max(of[id] ?? 0, n);
    const list = Object.entries(of).map(([id, n]) => ({ id, n })).sort((a, b) => timeOf(b.id, b.n) - timeOf(a.id, a.n));
    const count = (manga: boolean) => sum(list.filter((t) => !!known[t.id]?.manga === manga).map((t) => t.n));
    return {
      day: i + 1,
      e: count(false),
      c: count(true),
      minutes: sum(list.map((t) => timeOf(t.id, t.n))),
      titles: list.filter((t) => known[t.id]),
      finished: finished.filter((l) => l.completedAt === `${month}-${two(i + 1)}`).map((l) => String(l.id)),
    };
  });

  let streak = { days: 0, from: 0 };
  let run = 0;
  for (const d of days) {
    run = d.e + d.c ? run + 1 : 0;
    if (run > streak.days) streak = { days: run, from: d.day - run + 1 };
  }
  const busiest = days.reduce((a, b) => (b.minutes > a.minutes ? b : a));
  const chapters = total(true, counted?.c ?? 0, (t) => t.n);
  const minutes = Math.round(total(false, counted?.m ?? 0, (t) => t.minutes));

  return {
    month,
    episodes: total(false, counted?.e ?? 0, (t) => t.n),
    chapters,
    minutes,
    time: minutes + chapters * CHAPTER_MINUTES,
    titles,
    finished,
    days,
    hours,
    streak,
    busiest: busiest.e + busiest.c ? busiest : null,
    active: days.filter((d) => d.e + d.c).length,
  };
}

/** "3 episodes and 12 chapters" */
export function amountText(e: number, c: number): string {
  const part = (n: number, word: string) => (n ? [`${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`] : []);
  return [...part(e, "episode"), ...part(c, "chapter")].join(" and ") || "nothing";
}

type Average = (id: string) => number | null | undefined;

/**
 * The month's titles, best first. How much time one had and how good it was count the same: the time as a square root,
 * so a hundred chapters aren't ten times the points of ten; the good is your rating, or everyone's when you gave none
 * (6.5 when nobody did). `points` is 0–100.
 */
export function rankTitles(titles: RecapTitle[], average: Average): (RecapTitle & { points: number })[] {
  const most = Math.max(1, ...titles.map((t) => t.minutes));
  return titles
    .map((t) => ({ ...t, points: 50 * Math.sqrt(t.minutes / most) + (t.score || average(t.id) || 65) / 2 }))
    .sort((a, b) => b.points - a.points || b.minutes - a.minutes);
}

/** The month's ratings: yours, and how they compare with everyone's average (both 0–100). */
export function recapRatings(r: Recap, average: Average) {
  const all = new Map(r.titles.map((t) => [t.id, t]));
  // A title finished on the list without any progress is only in `finished`.
  for (const l of r.finished) {
    const id = String(l.id);
    if (!all.has(id)) all.set(id, { id, n: 0, title: l.title, cover: l.cover, manga: isManga(l), minutes: 0, score: l.score });
  }
  const list = [...all.values()];
  const rated = list.filter((t) => t.score).sort((a, b) => b.score - a.score || b.minutes - a.minutes);
  const known = list.flatMap((title) => {
    const avg = average(title.id);
    return avg ? [{ title, avg, by: title.score - avg }] : [];
  });
  const both = known.filter((k) => k.title.score);
  return {
    /** Best first. */
    rated,
    mean: rated.length ? sum(rated.map((t) => t.score)) / rated.length : 0,
    /** How many titles you gave a 1, a 2 … a 10. */
    spread: Array.from({ length: 10 }, (_, i) => rated.filter((t) => Math.max(1, Math.round(t.score / 10)) === i + 1).length),
    /** How far above everyone else you rate, once there are a few titles to say so. */
    above: both.length >= 3 ? sum(both.map((k) => k.by)) / both.length : null,
    /** The title you and everyone else disagree on most, by a point or more. */
    boldest: both.filter((k) => Math.abs(k.by) >= 10).sort((a, b) => Math.abs(b.by) - Math.abs(a.by))[0] ?? null,
    /** What everyone else rates highest of what you had on. */
    acclaimed: known.sort((a, b) => b.avg - a.avg)[0] ?? null,
  };
}

/** The month's genres by the time each had, most first (`n`: minutes). */
export function recapGenres(titles: RecapTitle[], genres: (id: string) => string[] | null | undefined) {
  const out: Record<string, { name: string; n: number; titles: RecapTitle[] }> = {};
  for (const t of titles) {
    for (const name of genres(t.id) ?? []) {
      const g = (out[name] ??= { name, n: 0, titles: [] });
      g.n += t.minutes;
      g.titles.push(t);
    }
  }
  return Object.values(out).sort((a, b) => b.n - a.n);
}

/** A month mostly of one genre makes you this. The more telling genres come first: nearly everything is also Action or Comedy. */
const GENRE_KINDS: Record<string, [name: string, icon: string]> = {
  Music: ["Front row", "mic"],
  Sports: ["Team player", "flame"],
  Mecha: ["Pilot", "power"],
  Horror: ["Fearless", "eye"],
  Mystery: ["Detective", "search"],
  Psychological: ["Overthinker", "bulb"],
  Thriller: ["Edge of the seat", "bolt"],
  "Slice of Life": ["Comfort watcher", "home"],
  Romance: ["Hopeless romantic", "heart"],
  "Sci-Fi": ["Future thinker", "sparkle"],
  Supernatural: ["Ghost chaser", "moon"],
  Drama: ["Here for the tears", "cloud"],
  Fantasy: ["World hopper", "compass"],
  Adventure: ["Adventurer", "compass"],
  Action: ["Adrenaline seeker", "bolt"],
  Comedy: ["Here for the laughs", "chat"],
};

/** What kind of viewer the month makes you: the first of these that fits, with the number behind it. */
export function viewerKind(r: Recap, genres: { name: string; n: number }[] = []): { name: string; why: string; icon: string } {
  const plays = sum(r.hours);
  const late = sum([22, 23, 0, 1, 2, 3].map((h) => r.hours[h]));
  const early = sum([5, 6, 7, 8, 9].map((h) => r.hours[h]));
  const all = sum(r.titles.map((t) => t.minutes));
  const count = sum(r.titles.map((t) => t.n));
  const top = r.titles[0];
  const share = (n: number, of: number) => `${Math.round((n / of) * 100)}%`;
  const amount = (d: RecapDay) => d.e + d.c;
  const [y, m] = r.month.split("-").map(Number);
  // How many had a day, and how the time was spread over them.
  const dated = sum(r.days.map(amount));
  const time = (days: RecapDay[]) => sum(days.map((d) => d.minutes));
  const spent = time(r.days);
  const weekend = time(r.days.filter((d) => new Date(y, m - 1, d.day).getDay() % 6 === 0));
  const ending = time(r.days.slice(-10));
  const rated = r.finished.filter((l) => l.score);
  const rating = sum(rated.map((l) => l.score)) / rated.length / 10;
  const mostly = Object.keys(GENRE_KINDS).flatMap((g) => genres.filter((x) => x.name === g && x.n / all >= 0.6))[0];

  // One season in one day.
  const sitting = r.busiest?.titles.find((d) => d.n >= 11 && r.titles.some((t) => t.id === d.id && !t.manga));
  const sat = sitting && r.titles.find((t) => t.id === sitting.id);
  if (sat) return { name: "Season slayer", why: `${amountText(sitting.n, 0)} of ${sat.title} in a single day.`, icon: "flame" };
  const pages = Math.max(...r.days.map((d) => d.c));
  if (pages >= 60) return { name: "Speed reader", why: `${amountText(0, pages)} in a single day.`, icon: "bolt" };
  if (r.chapters >= 30 && r.chapters > r.episodes * 3) return { name: "Page turner", why: `${amountText(0, r.chapters)} read${r.episodes ? `, and only ${amountText(r.episodes, 0)} watched` : ""}.`, icon: "book" };
  if (plays >= 5 && late / plays >= 0.4) return { name: "Night owl", why: `${amountText(late, 0)} ended between 10 PM and 4 AM.`, icon: "moon" };
  if (plays >= 5 && early / plays >= 0.35) return { name: "Early bird", why: `${amountText(early, 0)} ended before 10 in the morning.`, icon: "sun" };
  const noon = r.hours[11] + r.hours[12] + r.hours[13];
  if (plays >= 5 && noon / plays >= 0.4) return { name: "Lunch breaker", why: `${amountText(noon, 0)} ended between 11 AM and 2 PM.`, icon: "clock" };
  if (r.active === r.days.length) return { name: "Perfect attendance", why: `Something every single day, all ${r.days.length} of them.`, icon: "calendar" };
  if (r.minutes >= 60 * 60) return { name: "Marathon runner", why: `${Math.round(r.minutes / 60)} hours of anime in one month.`, icon: "monitor" };
  if (r.busiest && r.busiest.e >= 8) return { name: "Binge watcher", why: `${amountText(r.busiest.e, 0)} in a single day.`, icon: "bolt" };
  if (dated >= 8 && r.active >= 3 && weekend / spent >= 0.75) return { name: "Weekend warrior", why: `${share(weekend, spent)} of your month happened on Saturdays and Sundays.`, icon: "sun" };
  if (r.streak.days >= 7) return { name: "Creature of habit", why: `Something every day, ${r.streak.days} days in a row.`, icon: "calendar" };
  if (rated.length >= 4 && rating <= 6) return { name: "Tough critic", why: `${rating.toFixed(1)} out of 10 on average, over ${rated.length} titles.`, icon: "eye" };
  if (rated.length >= 4 && rating >= 9) return { name: "Big softie", why: `${rating.toFixed(1)} out of 10 on average, over ${rated.length} titles.`, icon: "heart" };
  if (r.finished.length >= 5) return { name: "Finisher", why: `You saw ${r.finished.length} titles through to the end.`, icon: "check" };
  if (mostly && count >= 5) return { name: GENRE_KINDS[mostly.name][0], why: `${share(mostly.n, all)} of your month was ${mostly.name}.`, icon: GENRE_KINDS[mostly.name][1] };
  if (r.titles.length >= 8) return { name: "Explorer", why: `Your month was spread over ${r.titles.length} titles.`, icon: "compass" };
  if (top && r.titles.length > 1 && top.minutes / all >= 0.6) return { name: "Loyal fan", why: `${share(top.minutes, all)} of your month was ${top.title}.`, icon: "heart" };
  if (top && r.titles.length === 1 && top.n >= 5) return { name: "One and only", why: `${top.title}, and nothing else.`, icon: "single" };
  if (r.episodes >= 10 && r.chapters >= 10) return { name: "Double life", why: `${amountText(r.episodes, r.chapters)}.`, icon: "layers" };
  if (dated >= 8 && ending / spent >= 0.75) return { name: "Late bloomer", why: `${share(ending, spent)} of it came in the last ten days.`, icon: "sparkle" };
  if (r.active >= 8 && Math.max(...r.days.map(amount)) <= 2) return { name: "Slow burner", why: `Never more than two in a day, over ${r.active} days.`, icon: "flame" };
  return { name: "Easygoing", why: "You took the month at your own pace.", icon: "cloud" };
}
