import assert from "node:assert/strict";
import { test } from "node:test";
import { canDrop, copiesOf, episodeFile, hasRoom, isStale, pictureToSave, piecesOf, placesToTry, sizeText, speedText, timeText } from "../lib/saved-rules.ts";

const ch = (id: string, number: string) => ({ id, number, title: null, publishedAt: null }) as never;

test("a chapter is only ever saved from the free servers", () => {
  const sources = { atsumaru: [ch("at-1", "5")], mangafire: [ch("mf-1", "5")], weebcentral: [ch("wc-1", "5")], mangapill: [ch("mp-1", "5.0"), ch("mp-2", "6")] };
  assert.deepEqual(copiesOf({ id: "at-1", number: "5" }, sources), ["mp-1", "wc-1"]);
  assert.deepEqual(copiesOf({ id: "wc-1", number: "5" }, sources), ["wc-1", "mp-1"]);
  assert.deepEqual(copiesOf({ id: "at-9", number: "9" }, sources), []);
});

test("a cover never comes through the paid proxy either", () => {
  assert.equal(pictureToSave("/api/manga/image?u=https%3A%2F%2Fcdn.atsu.moe%2Fa.webp"), null);
  assert.equal(pictureToSave("https://atsu.moe/static/a.webp"), null);
  assert.equal(pictureToSave("/api/cover?u=a"), "/api/cover?u=a");
  assert.match(pictureToSave("https://cdn.readdetectiveconan.com/a.png")!, /^\/api\/manga\/image\?u=/);
});

test("a chapter carries on from the copy it was coming from", () => {
  assert.deepEqual(placesToTry({ from: ["mp-1", "wc-1"], src: "wc-1" }), ["wc-1", "mp-1"]);
});

test("an episode's file has a name every system takes", () => {
  assert.equal(episodeFile('Re:ZERO / "Start"?', "1"), "Re ZERO Start - E01.mp4");
  assert.equal(episodeFile("One", "1100", "dub"), "One - E1100 (Dub).mp4");
});

test("an episode's pieces are the whole file, each byte once", () => {
  for (const size of [1, 2 * 1024 ** 2, 2 * 1024 ** 2 + 1, 345_678_901]) {
    const ranges = piecesOf("/x", size).map((p) => p.range!);
    assert.equal(ranges[0].from, 0);
    assert.equal(ranges.at(-1)!.to, size - 1);
    ranges.slice(1).forEach((r, i) => assert.equal(r.from, ranges[i].to + 1));
  }
});

test("times and speeds read like a person would say them", () => {
  assert.deepEqual([200, 41_400, 60_000, 72_000, 3600_000, 3800_000].map(timeText), ["1 s", "41 s", "1 min", "1 min 12 s", "1 h", "1 h 3 min"]);
  assert.deepEqual([655_360, 12_373_196].map(speedText), ["640 KB/s", "11.8 MB/s"]);
});

test("an episode stays here while the browser may still be asking about it", () => {
  const [min, hour] = [60_000, 3600_000];
  const now = 100 * 24 * hour;
  assert.equal(canDrop({}, now, true), false);
  assert.equal(canDrop({ given: now - 23 * hour }, now), false);
  assert.equal(canDrop({ given: now - 24 * hour }, now), true);
  assert.equal(canDrop({ given: now - 2 * min }, now, true), false);
  assert.equal(canDrop({ given: now - 2 * min, tapped: true }, now, true), true);
  assert.equal(canDrop({ given: now - 2 * min, tapped: true }, now), false);
});

test("only what was finished a day ago, after saving it, is deleted", () => {
  const day = 86400_000;
  assert.equal(isStale({ state: "done", finishedAt: 1 }, day + 1), true);
  assert.equal(isStale({ state: "done", finishedAt: 1 }, day), false);
  assert.equal(isStale({ state: "done" }, day * 9), false);
  assert.equal(isStale({ state: "saving", finishedAt: 1 }, day * 9), false);
});

test("the limit counts in real gigabytes, and none means none", () => {
  assert.equal(hasRoom(2 * 1024 ** 3 - 1, 2), true);
  assert.equal(hasRoom(2 * 1024 ** 3, 2), false);
  assert.equal(hasRoom(1e15, 0), true);
  assert.deepEqual([6.7e6, 330 * 1024 ** 2, 2.9 * 1024 ** 3, 5 * 1024 ** 3].map(sizeText), ["6.4 MB", "330 MB", "2.9 GB", "5 GB"]);
});
