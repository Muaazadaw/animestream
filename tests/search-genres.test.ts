import assert from "node:assert/strict";
import { test } from "node:test";
import { ADULT_GENRE, bakaTerms, crudeTag, genreQuestions, MANGA_GENRES, MANGA_THEMES, OR_LIMIT } from "../lib/search-genres.ts";

test("all of them: one question, a genre and a tag each in their own list", () => {
  assert.deepEqual(genreQuestions({ genres: ["Action", "Isekai", ADULT_GENRE] }).any, [{ genres: ["Action"], tags: ["Isekai"] }]);
  assert.deepEqual(genreQuestions({}).any, [{ genres: undefined, tags: undefined }]);
});

test("Harem is any of the three harems, next to the other picks", () => {
  const { any } = genreQuestions({ genres: ["Harem", "Romance", "Harem"] });
  assert.deepEqual(any.map((q) => q.tags), [["Female Harem"], ["Male Harem"], ["Mixed Gender Harem"]]);
  assert.ok(any.every((q) => q.genres?.join() === "Romance"));
  assert.deepEqual(genreQuestions({ tags: ["Harem"] }).any.length, 3);
});

test("any of them: one question per pick, up to the limit", () => {
  assert.deepEqual(genreQuestions({ genres: ["Action", "Zombies"], match: "or" }).any, [{ genres: ["Action"], tags: undefined }, { genres: undefined, tags: ["Zombie"] }]);
  const plain = MANGA_GENRES.filter((g) => g !== "Harem" && g !== ADULT_GENRE);
  assert.equal(genreQuestions({ genres: plain, match: "or" }).any.length, OR_LIMIT);
});

test("excluded ones go with every question", () => {
  assert.deepEqual(genreQuestions({ exclude: ["Horror", "School Life"] }).not, { genres: ["Horror"], tags: ["School"] });
});

test("tags about sexual violence are left out, ordinary ones stay", () => {
  assert.deepEqual(["Rapist Protagonist", "Sexual Abuse", "Rape", "Therapist", "Grapes", "Heterosexual", "Harem", "Big Breasts"].filter(crudeTag), ["Rapist Protagonist", "Sexual Abuse", "Rape"]);
});

test("the second database gets its own names", () => {
  assert.deepEqual(bakaTerms(["Sci-Fi", "Mahou Shoujo", "Harem", "Philosophical", ADULT_GENRE, "Time Travel"]), { genres: ["sci-fi", "mahou_shoujo", "harem"], tags: ["Philosophy", "Time Travel"] });
  assert.equal(new Set([...MANGA_GENRES, ...MANGA_THEMES]).size, MANGA_GENRES.length + MANGA_THEMES.length);
});
