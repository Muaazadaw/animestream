import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { emptyState, mergeState, type LibraryState, type ListEntry } from "../lib/state.ts";

// The app's own imports have no file ending; node needs one.
registerHooks({ resolve: (name, ctx, next) => next(name.startsWith("./") && !name.endsWith(".ts") ? `${name}.ts` : name, ctx) });
const { amountText, monthRecap, playsByMonth, rankTitles, recapGenres, recapMonths, recapRatings, viewerKind } = await import("../lib/wrapped.ts");

const at = (day: number, hour = 20) => new Date(2026, 10, day, hour).getTime();
const show = (id: number, more: Partial<ListEntry> = {}): ListEntry => ({ id, title: `Show ${id}`, cover: null, status: "CURRENT", progress: 0, score: 0, updatedAt: 1, ...more });
const recap = (s: LibraryState, month = "2026-11") => monthRecap(s, month, playsByMonth(s, 0.8));

test("days, streak, busiest day and hours come from watched episodes, before days were counted", () => {
  const s = emptyState();
  s.lists = { 1: show(1), 2: show(2) };
  s.positions = {
    "1:1": { t: 1440, d: 1440, u: at(3, 23) },
    "1:2": { t: 1440, d: 1440, u: at(4, 23) },
    "2:1": { t: 1300, d: 1440, u: at(4, 22) },
    "1:3": { t: 100, d: 1440, u: at(5) }, // barely started
    "1:4": { t: 1440, d: 1440, u: at(9, 1) },
    "1:5": { t: 1440, d: 1440, u: new Date(2026, 9, 31).getTime() }, // October
  };
  const r = recap(s);
  assert.deepEqual([r.episodes, r.minutes, r.chapters, r.active], [4, 96, 0, 3]);
  assert.deepEqual(r.streak, { days: 2, from: 3 });
  assert.deepEqual([r.busiest?.day, r.busiest?.e], [4, 2]);
  assert.deepEqual([r.hours[23], r.hours[22], r.hours[1]], [2, 1, 1]);
  assert.deepEqual(r.titles.map((t) => [t.id, t.n]), [["1", 3], ["2", 1]]);
  assert.equal(r.days.length, 30);
  assert.deepEqual(recapMonths(s, playsByMonth(s, 0.8)), ["2026-11", "2026-10"]);
});

test("the same episode known from two places counts once, and chapters show on their day", () => {
  const s = emptyState();
  s.lists = { 7: show(7, { type: "MANGA", format: "MANGA" }) };
  s.history = [{ id: 1, title: "Show 1", cover: null, episode: 2, time: 1, duration: 1, updatedAt: 1 }];
  s.positions = { "1:1": { t: 1440, d: 1440, u: at(20) }, "1:2": { t: 1440, d: 1440, u: at(22) } };
  s.activity = {
    "2026-11": {
      e: 2, m: 48, c: 5,
      top: { 1: { n: 2, title: "Show 1", cover: null }, 7: { n: 5, title: "Show 7", cover: null, manga: true } },
      days: { "20": { 1: 1, 7: 5 }, "21": { 1: 1 } }, // episode 2 was finished on the 21st and opened again on the 22nd
    },
  };
  const r = recap(s);
  assert.deepEqual([r.episodes, r.minutes, r.chapters], [2, 48, 5]);
  assert.deepEqual(r.days.filter((d) => d.e + d.c).map((d) => [d.day, d.e, d.c]), [[20, 1, 5], [21, 1, 0]]);
});

test("a title finished elsewhere counts with its own episode length", () => {
  const s = emptyState();
  s.lists = { 5: show(5, { status: "COMPLETED", progress: 12, completedAt: "2026-11-08" }) };
  const r = monthRecap(s, "2026-11", {}, { 5: 50 });
  assert.deepEqual([r.episodes, r.minutes, r.active, r.busiest], [12, 600, 0, null]);
  assert.deepEqual(r.days[7].finished, ["5"]);
});

test("an empty month is empty", () => {
  const r = recap(emptyState());
  assert.deepEqual([r.episodes, r.chapters, r.minutes, r.titles.length, r.streak.days, r.busiest], [0, 0, 0, 0, 0, null]);
  assert.equal(viewerKind(r).name, "Easygoing");
});

test("genres add up over titles, and the viewer kind names its number", () => {
  const s = emptyState();
  s.lists = { 1: show(1), 2: show(2) };
  s.positions = Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [`${n > 4 ? 2 : 1}:${n}`, { t: 1440, d: 1440, u: at(n, 23) }]));
  const r = recap(s);
  const g = recapGenres(r.titles, (id) => (id === "1" ? ["Action", "Drama"] : ["Drama"]));
  assert.deepEqual(g.map((x) => [x.name, x.n]), [["Drama", 144], ["Action", 96]]); // minutes
  assert.equal(viewerKind(r).name, "Night owl");
  assert.equal(amountText(1, 12), "1 episode and 12 chapters");
});

test("chapters and episodes are compared by time, and the ranking by time and rating", () => {
  const s = emptyState();
  const manga = { type: "MANGA", format: "MANGA" } as const;
  s.lists = { 1: show(1, { score: 90 }), 2: show(2, { ...manga }), 3: show(3, { ...manga, score: 40 }), 4: show(4, { score: 100 }) };
  s.activity = {
    "2026-11": {
      e: 14, m: 336, c: 130,
      top: { 1: { n: 12, title: "Show 1", cover: null }, 2: { n: 60, title: "Show 2", cover: null, manga: true }, 3: { n: 70, title: "Show 3", cover: null, manga: true }, 4: { n: 2, title: "Show 4", cover: null } },
      days: { "03": { 1: 4 }, "04": { 1: 2, 2: 9 } },
    },
  };
  const r = recap(s);
  // 12 episodes are 288 minutes; 60 and 70 chapters are 300 and 350.
  assert.deepEqual(r.titles.map((t) => [t.id, t.minutes]), [["3", 350], ["2", 300], ["1", 288], ["4", 48]]);
  assert.deepEqual([r.time, r.busiest?.day], [336 + 650, 3]); // four episodes outlast two and nine chapters
  assert.equal(r.days[3].titles[0].id, "1"); // and on the 4th two episodes come before nine chapters
  // The show rated 9 comes first, though both manga had more; two episodes rated 10 don't beat a month's worth of it.
  assert.deepEqual(rankTitles(r.titles, () => null).map((t) => t.id), ["1", "2", "3", "4"]);
  // Without a rating of your own, everyone's counts.
  assert.equal(rankTitles(r.titles, (id) => (id === "2" ? 95 : null))[0].id, "2");
});

test("ratings: best first, how they spread, and where you and everyone else disagree", () => {
  const s = emptyState();
  s.lists = Object.fromEntries([[1, 100], [2, 85], [3, 40], [4, 0]].map(([id, score]) => [id, show(id, { score, status: "COMPLETED", completedAt: "2026-11-08", progress: id === 2 ? 0 : 12 })]));
  const averages: Record<string, number> = { 1: 80, 2: 80, 3: 75, 4: 90 };
  const x = recapRatings(recap(s), (id) => averages[id]);
  assert.deepEqual(x.rated.map((t) => [t.id, t.score]), [["1", 100], ["2", 85], ["3", 40]]);
  assert.deepEqual([x.mean, x.above, x.spread], [75, -10 / 3, [0, 0, 0, 1, 0, 0, 0, 0, 1, 1]]);
  assert.deepEqual([x.boldest?.title.id, x.boldest?.by, x.acclaimed?.title.id], ["3", -35, "4"]);
  // Nothing rated, or nothing known about it: nothing is made up.
  const none = recapRatings(recap(emptyState()), () => null);
  assert.deepEqual([none.rated, none.mean, none.above, none.boldest, none.acclaimed], [[], 0, null, null, null]);
});

test("days counted on two devices merge to the larger count of each title", () => {
  const on = (days: Record<string, Record<string, number>>) => ({ ...emptyState(), activity: { "2026-11": { e: 1, m: 1, c: 0, top: {}, days } } });
  const m = mergeState(on({ "03": { 1: 2 } }), on({ "03": { 1: 1, 2: 4 }, "04": { 1: 1 } })).activity!["2026-11"];
  assert.deepEqual(m.days, { "03": { 1: 2, 2: 4 }, "04": { 1: 1 } });
});

test("each type is given for its own kind of month, with its number", () => {
  const none = recap(emptyState());
  // Days as [day, episodes, chapters], titles as [id, amount, manga].
  const month = (o: { days?: [number, number, number][]; titles?: [string, number, boolean?][]; hours?: Record<number, number>; scores?: number[]; minutes?: number; streak?: number }) => {
    const days = none.days.map((d) => {
      const [, e = 0, c = 0] = o.days?.find(([day]) => day === d.day) ?? [];
      return { ...d, e, c, minutes: e * 24 + c * 5, titles: e + c && o.titles ? [{ id: o.titles[0][0], n: e + c }] : [] };
    });
    const titles = (o.titles ?? []).map(([id, n, manga = false]) => ({ id, n, manga, title: `Show ${id}`, cover: null, minutes: n * (manga ? 5 : 24), score: 0 }));
    const of = (manga: boolean) => titles.filter((t) => t.manga === manga).reduce((n, t) => n + t.n, 0);
    const busiest = days.reduce((a, b) => (b.minutes > a.minutes ? b : a));
    return {
      ...none, days, titles, episodes: of(false), chapters: of(true), minutes: o.minutes ?? 0,
      hours: none.hours.map((_, h) => o.hours?.[h] ?? 0),
      finished: (o.scores ?? []).map((score, i) => show(i, { score })),
      active: days.filter((d) => d.e + d.c).length,
      busiest: busiest.e + busiest.c ? busiest : null,
      streak: { days: o.streak ?? 0, from: 1 },
    };
  };
  const kind = (o: Parameters<typeof month>[0], genres?: { name: string; n: number }[]) => viewerKind(month(o), genres);
  const every = (n: number, step = 1): [number, number, number][] => Array.from({ length: n }, (_, i) => [1 + i * step, 1, 0]);

  assert.equal(kind({ days: [[3, 12, 0]], titles: [["1", 12]] }).why, "12 episodes of Show 1 in a single day.");
  assert.equal(kind({ days: [[3, 0, 80]], titles: [["1", 80, true]] }).name, "Speed reader");
  assert.equal(kind({ titles: [["1", 40, true]] }).name, "Page turner");
  assert.equal(kind({ hours: { 6: 5 } }).name, "Early bird");
  assert.equal(kind({ hours: { 12: 4, 18: 3 } }).name, "Lunch breaker");
  assert.equal(kind({ days: every(30), titles: [["1", 15], ["2", 15]] }).name, "Perfect attendance");
  assert.equal(kind({ minutes: 4000 }).name, "Marathon runner");
  assert.equal(kind({ days: [[3, 9, 0]], titles: [["1", 5], ["2", 4]] }).name, "Binge watcher");
  assert.equal(kind({ days: [[7, 4, 0], [8, 3, 0], [14, 3, 0], [18, 1, 0]] }).why, "91% of your month happened on Saturdays and Sundays.");
  assert.equal(kind({ streak: 8 }).name, "Creature of habit");
  assert.equal(kind({ scores: [40, 50, 60, 55] }).why, "5.1 out of 10 on average, over 4 titles.");
  assert.equal(kind({ scores: [90, 100, 95, 90, 0] }).why, "9.4 out of 10 on average, over 4 titles.");
  assert.equal(kind({ scores: [70, 70, 70, 80, 80] }).name, "Finisher");
  assert.equal(kind({ titles: Array.from({ length: 8 }, (_, i) => [String(i), 1]) }).name, "Explorer");
  assert.equal(kind({ titles: [["1", 7], ["2", 3]] }).why, "70% of your month was Show 1.");
  assert.equal(kind({ titles: [["1", 6]] }).name, "One and only");
  assert.equal(kind({ titles: [["1", 6], ["2", 6], ["3", 12, true]] }).name, "Double life");
  assert.equal(kind({ days: [[2, 1, 0], [24, 4, 0], [25, 4, 0]] }).name, "Late bloomer");
  assert.equal(kind({ days: every(9, 2) }).name, "Slow burner");
  // A genre needs most of the month, and the more telling one wins over a broad one.
  const pair: [string, number][] = [["1", 5], ["2", 5]];
  assert.equal(kind({ titles: pair }, [{ name: "Comedy", n: 240 }, { name: "Romance", n: 192 }]).why, "80% of your month was Romance.");
  assert.equal(kind({ titles: pair }, [{ name: "Romance", n: 120 }]).name, "Easygoing");
});
