// node --test tests/   (Node 22.6+ strips the types itself)
import assert from "node:assert/strict";
import { test } from "node:test";
import { ACTIVE_SOURCES, mergeChapters, numberInId } from "../lib/manga/sources.ts";
import { norm, pickByName } from "../lib/manga/text.ts";

const ch = (id: string, number: string) => ({ id, number, title: null, pages: 0, group: null, publishedAt: null });
const nums = (l: { number: string }[]) => l.map((c) => c.number);

test("half chapters come from one source only, so two numberings never mix", () => {
  const merged = mergeChapters(
    {
      mangapill: [ch("mp-1", "1"), ch("mp-2", "2"), ch("mp-2.5", "2.5"), ch("mp-3", "3")],
      mangakatana: [ch("mk-1", "1"), ch("mk-3.5", "3.5"), ch("mk-3", "3"), ch("mk-4", "4")],
    },
    "mangapill",
  );
  assert.deepEqual(nums(merged), ["1", "2", "2.5", "3", "4"]);
});

test("a source later in the order still fills in whole chapters the first lacks", () => {
  const merged = mergeChapters({ mangapill: [ch("a", "1"), ch("b", "3")], mangakatana: [ch("c", "2")] }, "mangapill");
  assert.deepEqual(nums(merged), ["1", "2", "3"]);
});

test("Atsumaru only fills in what the others lack, however fast it was, unless it is the chosen source", () => {
  const sources = { atsumaru: [ch("at-1", "1"), ch("at-2", "2")], weebcentral: [ch("wc-1", "1")], mangabuddy: [ch("bd-3", "3")] };
  assert.deepEqual(mergeChapters(sources, "", { atsumaru: 50, weebcentral: 900 }).map((c) => c.id), ["wc-1", "at-2"]);
  assert.deepEqual(mergeChapters(sources, "atsumaru").map((c) => c.id), ["at-1", "at-2"]);
  assert.ok(!ACTIVE_SOURCES.some((s) => s.id === "mangabuddy")); // only for search and Trending
});

test("a series' own name beats another series that lists it as one of its names", () => {
  const wanted = new Set([norm("The Heavenly Demon Wants a Quiet Life"), norm("천마는 조용히 살고싶다")]);
  const list = [
    { title: "The Heavenly Demon Can't Live a Normal Life", alt: ["천마는 조용히 살고싶다"] },
    { title: "The Heavenly Demon Wants a Quiet Life", alt: null },
  ];
  assert.equal(pickByName(list, wanted, (s) => s.title, (s) => s.alt ?? []), list[1]);
  assert.equal(pickByName(list.slice(0, 1), wanted, (s) => s.title, (s) => s.alt ?? []), list[0]);
  assert.equal(pickByName(list, new Set(["x"]), (s) => s.title, () => [null]), undefined);
});

test("an old chapter link still says which chapter it was", () => {
  assert.equal(numberInId("bd-hunter-x-hunter.chapter-390"), "390");
  assert.equal(numberInId("bd-solo-leveling.chapter-12-5"), "12.5");
  assert.equal(numberInId("mp-3374-10001000"), null);
});

test("chapters without a number are kept (not merged into one) and sort last", () => {
  const merged = mergeChapters({ mangapill: [ch("x", "Special"), ch("y", "Extra"), ch("a", "2"), ch("b", "1")] }, "mangapill");
  assert.deepEqual(nums(merged), ["1", "2", "Special", "Extra"]);
});

test("20.1 and 20.10 are one chapter; 0.1 comes before 1", () => {
  const merged = mergeChapters({ mangapill: [ch("a", "20.1"), ch("b", "20.10"), ch("c", "1"), ch("d", "0.1")] }, "mangapill");
  assert.deepEqual(nums(merged), ["0.1", "1", "20.1"]);
});
