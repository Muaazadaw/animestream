// node --test tests/   (Node 22.6+ strips the types itself)
import assert from "node:assert/strict";
import { test } from "node:test";
import { formatBranches, searchResult } from "../lib/search-formats.ts";

test("Manhwa + Manhua is MANGA from Korea, China and Taiwan only", () => {
  assert.deepEqual(formatBranches(["MANHWA", "MANHUA"]), [{ formats: ["MANGA"], countryIn: ["KR", "CN", "TW"] }]);
});

test("Manga alone leaves the Korean and Chinese comics out", () => {
  assert.deepEqual(formatBranches(["MANGA"]), [{ formats: ["MANGA"], countryNotIn: ["KR", "CN", "TW"] }]);
});

test("Manga + Manhwa + Manhua is every comic", () => {
  assert.deepEqual(formatBranches(["MANGA", "MANHWA", "MANHUA"]), [{ formats: ["MANGA"] }]);
});

test("a picked country is ANDed with the formats", () => {
  assert.deepEqual(formatBranches(["MANHWA"], "KR"), [{ formats: ["MANGA"], countryIn: ["KR"] }]);
  assert.deepEqual(formatBranches(["MANHWA"], "JP"), []);
  assert.deepEqual(formatBranches(["MANHWA", "NOVEL"], "JP"), [{ formats: ["NOVEL"], countryIn: ["JP"] }]);
});

test("comics with another format are two branches, merged in the sort's order", () => {
  assert.deepEqual(formatBranches(["MANHWA", "NOVEL"]), [{ formats: ["MANGA"], countryIn: ["KR"] }, { formats: ["NOVEL"] }]);
  const card = (id: number, popularity: number) => ({ id, popularity, title: {} }) as never;
  const page = searchResult(
    {
      b0: { pageInfo: { hasNextPage: false, total: 2 }, media: [card(1, 90), card(2, 10)] },
      b1: { pageInfo: { hasNextPage: true, total: 40 }, media: [card(3, 50)] },
    },
    { sort: "POPULARITY_DESC" },
  );
  assert.deepEqual(page.media.map((m) => m.id), [1, 3, 2]);
  assert.deepEqual(page.pageInfo, { hasNextPage: true, total: 42 });
});

test("anime formats are passed through", () => {
  assert.deepEqual(formatBranches(["TV", "MOVIE"]), [{ formats: ["TV", "MOVIE"], countryIn: undefined }]);
  assert.deepEqual(formatBranches([]), [{ formats: undefined, countryIn: undefined }]);
});
