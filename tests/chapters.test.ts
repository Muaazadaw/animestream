// node --test tests/   (Node 22.6+ strips the types itself)
import assert from "node:assert/strict";
import { test } from "node:test";
import { mergeChapters } from "../lib/manga/sources.ts";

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

test("chapters without a number are kept (not merged into one) and sort last", () => {
  const merged = mergeChapters({ mangapill: [ch("x", "Special"), ch("y", "Extra"), ch("a", "2"), ch("b", "1")] }, "mangapill");
  assert.deepEqual(nums(merged), ["1", "2", "Special", "Extra"]);
});

test("20.1 and 20.10 are one chapter; 0.1 comes before 1", () => {
  const merged = mergeChapters({ mangapill: [ch("a", "20.1"), ch("b", "20.10"), ch("c", "1"), ch("d", "0.1")] }, "mangapill");
  assert.deepEqual(nums(merged), ["0.1", "1", "20.1"]);
});
