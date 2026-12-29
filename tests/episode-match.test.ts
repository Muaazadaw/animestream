import assert from "node:assert/strict";
import { test } from "node:test";
import { lineUp, lineUpOwn, midday, ownNumbers, withDatesOf, type Dated, type Entry } from "../lib/episode-match.ts";

const DAY = 86_400_000;
/** `count` weekly episodes from a date on. */
const weekly = (season: number, from: string, count: number, name: string, first = 1): (Dated & { name: string })[] =>
  Array.from({ length: count }, (_, i) => ({ season, number: first + i, airDate: new Date(midday(from) + i * 7 * DAY).toISOString().slice(0, 10), name: `${name}${first + i}` }));
const entry = (from: string, count: number, more: Partial<Entry> = {}): Entry => ({
  aired: new Map(Array.from({ length: count }, (_, i) => [i + 1, midday(from) + 12 * 3600e3 + i * 7 * DAY])), start: midday(from), end: midday(from) + (count - 1) * 7 * DAY, count, ...more,
});
const names = (m: Map<number, { name: string }>) => [...m].map(([n, e]) => `${n}=${e.name}`).join(" ");

// SPY x FAMILY: one 25-episode season with a summer's break in it, then a season of 12.
const spy = [...weekly(1, "2022-04-09", 12, "a"), ...weekly(1, "2022-10-01", 13, "a", 13), ...weekly(2, "2023-10-07", 12, "b")];

test("a second cour gets its own names, not the next season's", () => {
  const cour2 = lineUp(spy, entry("2022-10-01", 13));
  assert.equal(cour2.get(6)?.name, "a18");
  assert.equal(names(cour2), Array.from({ length: 13 }, (_, i) => `${i + 1}=a${13 + i}`).join(" "));
  assert.equal(lineUp(spy, entry("2022-04-09", 12)).get(6)?.name, "a6");
  assert.equal(lineUp(spy, entry("2023-10-07", 12)).get(6)?.name, "b6");
});

test("without a schedule the first and last day are enough", () => {
  const old = { ...entry("2022-10-01", 13), aired: new Map() };
  assert.equal(lineUp(spy, old).get(6)?.name, "a18");
});

test("nothing that fits means no names", () => {
  assert.equal(lineUp(spy, entry("2024-04-06", 12)).size, 0);
  assert.equal(lineUp(spy, { aired: new Map(), start: null, end: null, count: 12 }).size, 0);
});

test("a recap that only AniList counts doesn't move the names after it", () => {
  const list = weekly(1, "2024-01-06", 12, "c").filter((e) => e.number !== 7).map((e, i) => ({ ...e, number: i + 1 }));
  assert.equal(names(lineUp(list, entry("2024-01-06", 12))), "1=c1 2=c2 3=c3 4=c4 5=c5 6=c6 8=c8 9=c9 10=c10 11=c11 12=c12");
});

test("a season dated a week early is still that season", () => {
  const early = weekly(3, "2024-01-06", 12, "d");
  assert.equal(lineUp([...weekly(2, "2023-01-07", 12, "x"), ...early], entry("2024-01-13", 12)).get(1)?.name, "d1");
});

test("all at once, and daily late at night", () => {
  const drop = Array.from({ length: 12 }, (_, i) => ({ season: 1, number: i + 1, airDate: "2024-03-01", name: `e${i + 1}` }));
  assert.equal(lineUp([...drop, ...weekly(2, "2025-01-01", 10, "f")], { aired: new Map(), start: midday("2024-03-01"), end: midday("2024-03-01"), count: 12 }).get(5)?.name, "e5");
  const daily = Array.from({ length: 30 }, (_, i) => ({ season: 1, number: i + 1, airDate: new Date(midday("2024-03-01") + i * DAY).toISOString().slice(0, 10), name: `g${i + 1}` }));
  const nightly = new Map(Array.from({ length: 10 }, (_, i) => [i + 1, Date.parse("2024-03-11T14:00:00Z") + i * DAY]));
  assert.equal(lineUp(daily, { aired: nightly, start: null, end: null, count: 10 }).get(1)?.name, "g11");
});

test("specials and shorts don't take the ordinary episodes of their week", () => {
  const show = [...weekly(1, "2024-01-06", 12, "h").map((e) => ({ ...e, runtime: 24 })), { season: 0, number: 4, airDate: "2024-02-03", name: "special", runtime: 24 }];
  assert.equal(names(lineUp(show, entry("2024-02-03", 1, { extra: true }))), "1=special");
  assert.equal(lineUp(show.slice(0, 12), entry("2024-02-03", 1, { extra: true })).size, 0);
  assert.equal(lineUp(show, entry("2024-01-06", 12, { minutes: 3 })).size, 0);
  assert.equal(lineUp(show, entry("2024-01-06", 12, { minutes: 24 })).size, 12);
});

test("a list kept per entry goes by its own numbers unless the dates disagree", () => {
  // An "episode 0" that only AniList counts: nothing for the first, and the rest one further.
  assert.equal(names(lineUpOwn(weekly(1, "2023-07-09", 12, "i"), entry("2023-07-02", 13))), Array.from({ length: 12 }, (_, i) => `${i + 2}=i${i + 1}`).join(" "));
  // Another part's list.
  assert.equal(lineUpOwn(weekly(1, "2022-04-09", 13, "j"), entry("2022-10-01", 13)).size, 0);
  assert.equal(lineUpOwn(weekly(1, "2002-04-09", 13, "j"), { ...entry("2002-10-01", 13), aired: new Map(), end: null }).size, 0);
  // No dates to go by.
  const undated = weekly(1, "2022-04-09", 6, "k").map((e) => ({ ...e, airDate: undefined }));
  assert.equal(lineUpOwn(undated, entry("2022-10-01", 6)).get(6)?.name, "k6");
});

test("a break AniList's schedule missed doesn't move the names by one", () => {
  // SAKAMOTO DAYS Part 2: episodes 1 and 2 on one day there, the rest a week early.
  const all = [...weekly(1, "2025-01-11", 11, "s"), ...weekly(1, "2025-07-14", 11, "s", 12)];
  const right = entry("2025-07-14", 11);
  const early = { ...right, aired: new Map([...right.aired].map(([n, at]) => [n, n === 1 ? at : at - 7 * DAY])) };
  const own = weekly(1, "2025-07-14", 11, "o");
  assert.equal(lineUp(all, withDatesOf(own, early)).get(6)?.name, "s17");
  // Nothing to put right, a list that isn't whole, one that begins another day (an "episode 0"): the schedule stays.
  assert.deepEqual(withDatesOf(own, right).aired, right.aired);
  assert.equal(withDatesOf(own.slice(0, 10), early), early);
  assert.equal(withDatesOf(weekly(1, "2025-07-21", 11, "o"), early), early);
});

test("a streaming site's own numbers", () => {
  const list = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => ({ title: `Episode ${from + i} - T${from + i}` }));
  assert.equal(ownNumbers(list(1, 12), 12).get(6)?.title, "T6");
  assert.equal(ownNumbers(list(13, 25), 13).get(6)?.title, "T18");
  // The whole show on a cour's entry, or part of a later one: can't tell which is which.
  assert.equal(ownNumbers(list(1, 25), 13).size, 0);
  assert.equal(ownNumbers(list(20, 25), 13).size, 0);
  assert.equal(ownNumbers(list(0, 12), 13).get(1)?.title, "T0");
  assert.equal(ownNumbers([], 13).size, 0);
});
