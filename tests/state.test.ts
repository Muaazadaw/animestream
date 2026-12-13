// node --test tests/   (Node 22.6+ strips the types itself)
import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyState, mergeState } from "../lib/state.ts";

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
