// node --test tests/   (Node 22.6+ strips the types itself)
import assert from "node:assert/strict";
import { test } from "node:test";
import { changedSince, emptyState, fixScores, mergeState, upNext } from "../lib/state.ts";

const entry = (id: number, progress: number, updatedAt: number) =>
  ({ id, title: "x", cover: null, status: "CURRENT", progress, score: 0, updatedAt }) as never;

test("the newer list entry wins whichever side it comes from", () => {
  const old = { ...emptyState(), lists: { "1": entry(1, 3, 100) } };
  const fresh = { ...emptyState(), lists: { "1": entry(1, 9, 200) } };
  assert.equal(mergeState(old, fresh).lists["1"].progress, 9);
  assert.equal(mergeState(fresh, old).lists["1"].progress, 9);
});

test("an entry removed after its last change stays removed", () => {
  const a = { ...emptyState(), lists: { "1": entry(1, 3, 100) } };
  const b = { ...emptyState(), removed: { history: {}, watchlist: {}, lists: { "1": 150 } } };
  assert.equal(mergeState(a, b).lists["1"], undefined);
});

test("a read mark and a later unread mark: the later one wins", () => {
  const a = { ...emptyState(), seen: { n1: 100 } };
  const b = { ...emptyState(), seen: { n1: -200 } };
  assert.equal(mergeState(a, b).seen.n1, -200);
});

test("a month's counts merge to the larger of each number, and old libraries without any still merge", () => {
  const top = (n: number) => ({ "1": { n, title: "x", cover: null } });
  const a = { ...emptyState(), activity: { "2026-11": { e: 10, m: 200, c: 3, top: top(5) } } };
  const b = { ...emptyState(), activity: { "2026-11": { e: 7, m: 300, c: 9, top: top(8) }, "2026-12": { e: 1, m: 20, c: 0, top: top(1) } } };
  const m = mergeState(a, b).activity!;
  assert.deepEqual([m["2026-11"].e, m["2026-11"].m, m["2026-11"].c, m["2026-11"].top["1"].n], [10, 300, 9, 8]);
  assert.equal(m["2026-12"].e, 1);
  const { activity: _gone, ...old } = emptyState();
  assert.deepEqual(mergeState(old, old).activity, {});
});

test("clearing the history also clears the positions the account still has, but not later ones", () => {
  const account = { ...emptyState(), positions: { "1:1": { t: 5, d: 10, u: 100 }, "1:2": { t: 5, d: 10 }, "1:3": { t: 5, d: 10, u: 300 } } };
  const device = { ...emptyState(), removed: { history: {}, watchlist: {}, lists: {}, clearedAt: 200 } };
  const merged = mergeState(account, device);
  assert.deepEqual(Object.keys(merged.positions), ["1:3"]);
  // Another device still sends its old positions: they stay gone.
  assert.deepEqual(Object.keys(mergeState(merged, account).positions), ["1:3"]);
  assert.equal(mergeState(merged, account).removed.clearedAt, 200);
});

const watched = (over: object) => ({ id: 1, title: "x", cover: null, episodes: 12, episode: 5, time: 1400, duration: 1420, updatedAt: 1, nextAt: 0, ...over }) as never;
const none = () => null;

test("Continue Watching: an unfinished episode stays, a finished one becomes the next", () => {
  assert.equal(upNext(watched({ time: 600 }), none)?.episode, 5);
  const next = upNext(watched({}), none);
  assert.deepEqual([next?.episode, next?.time, next?.duration], [6, 0, 0]);
  // The next one was already started, or was watched before and starts over.
  assert.equal(upNext(watched({}), () => ({ t: 300, d: 1420 }))?.time, 300);
  assert.equal(upNext(watched({}), () => ({ t: 1400, d: 1420 }))?.time, 0);
});

test("Continue Watching: a finished show, and one whose next episode isn't out, are left out", () => {
  assert.equal(upNext(watched({ episode: 12 }), none), null);
  assert.equal(upNext(watched({ nextAt: 2000 }), none, 1000), null);
  assert.equal(upNext(watched({ nextAt: 2000 }), none, 3000)?.episode, 6);
  assert.equal(upNext(watched({ nextAt: null }), none), null);
  // Saved before entries said so: left as it was, never an episode that may not exist.
  assert.equal(upNext(watched({ nextAt: undefined }), none)?.episode, 5);
  assert.equal(upNext(watched({ nextAt: undefined, episode: 12 }), none), null);
  // Players that never told a length: nothing says it was finished.
  assert.equal(upNext(watched({ time: 0, duration: 0 }), none)?.episode, 5);
});

test("the last sync before a page closes sends only what is new, and merging it gives the same library", () => {
  const old = { ...emptyState(), lists: { "1": entry(1, 3, 100), "2": entry(2, 1, 100) }, positions: { "1:1": { t: 5, d: 10, u: 100 } }, seen: { a: -100 } };
  const now = {
    ...old,
    lists: { ...old.lists, "2": entry(2, 2, 900) },
    positions: { ...old.positions, "2:2": { t: 7, d: 10, u: 900 } },
    seen: { a: -100, b: -900 },
    profile: { updatedAt: 900 },
    removed: { history: { "7": 900, "8": 100 }, watchlist: {}, lists: {} },
  };
  const sent = changedSince(now, 500);
  assert.deepEqual([Object.keys(sent.lists!), Object.keys(sent.positions!), Object.keys(sent.seen!), Object.keys(sent.removed!.history)], [["2"], ["2:2"], ["b"], ["7"]]);
  assert.deepEqual(mergeState(mergeState(emptyState(), old), sent).lists, now.lists);
  assert.deepEqual(changedSince(old, 500).profile, undefined);
});

test("a score meant out of 10 but stored as out of 100 is put right, and real ones are left alone", () => {
  const scored = (id: number, score: number) => ({ ...(entry(id, 1, 100) as object), score }) as never;
  const lists = { "1": scored(1, 7), "2": scored(2, 70), "3": scored(3, 10), "4": scored(4, 0), "5": scored(5, 8.5) };
  const scores = () => Object.values(fixScores(lists)).map((l) => l.score);
  assert.deepEqual(scores(), [70, 70, 10, 0, 85]);
  assert.deepEqual(scores(), [70, 70, 10, 0, 85]); // once is enough: reading again changes nothing more
});
