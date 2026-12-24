import assert from "node:assert/strict";
import { test } from "node:test";
import { findStrips, placeAfterJoin } from "../lib/manga/cut.ts";

/** "P" a page, "s" the strip cut off the page before it. Returns what was found, and how many pictures were looked at. */
async function find(chapter: string) {
  const looked = new Set<number>();
  const strips = await findStrips(chapter.length, async (i) => (looked.add(i), chapter[i] === "s"));
  return { found: [...chapter].map((_, i) => (strips.has(i) ? "s" : "P")).join(""), looked: looked.size };
}

test("strips cut off a page are found, wherever uncut pages sit between them", async () => {
  for (const chapter of ["PsPsPsPsPsPs", "PPPsPsPsPs", "PsPsPPsPsPPPsPs", "PsPsPsP", "Ps", "P", "", "Ps".repeat(60), "PP" + "Ps".repeat(40) + "PPP" + "Ps".repeat(20)]) assert.equal((await find(chapter)).found, chapter);
});

test("a chapter that isn't cut costs three looks, a cut one about half its pictures", async () => {
  assert.deepEqual(await find("P".repeat(60)), { found: "P".repeat(60), looked: 3 });
  assert.equal((await find("Ps".repeat(20))).looked, 21);
  assert.equal((await find("PP" + "Ps".repeat(100))).looked, 102); // covers first: not every page of the chapter
  assert.ok((await find("Ps".repeat(40) + "P" + "Ps".repeat(40))).looked <= 100); // one uncut page in the middle
});

test("you stay at the same spot when the strips join their pages", () => {
  const pieces = ["cover", "a", "a-strip", "b", "b-strip", "end"], whole = ["cover", "a", "b", "end"];
  const at = (i: number, f: number) => placeAfterJoin(pieces, whole, i, f);
  assert.deepEqual(at(0, 0.5), { i: 0, f: 0.5 });
  assert.deepEqual(at(1, 0.5), { i: 1, f: 0.46875 }); // 750 of 1500 px is 750 of 1600
  assert.deepEqual(at(2, 0.5), { i: 1, f: 0.96875 }); // halfway down the strip is the very bottom of its page
  assert.deepEqual(at(3, 0), { i: 2, f: 0 });
  assert.deepEqual(at(5, 0.25), { i: 3, f: 0.25 });
});
