import assert from "node:assert/strict";
import { test } from "node:test";
import { englishName, matchesSearch, nameKey } from "../lib/manga/text.ts";

const en = (title: string, more = {}) => ({ language: "en", title, ...more });

test("a title is found by any of its names, not by loosely related ones", () => {
  const others = ["Underworld Rumble", "The Nether World Mix of Jiang Long"];
  assert.ok(matchesSearch("Underworld Rumble", "Chaos In The Nether World", others));
  assert.ok(matchesSearch("underworld rum", "Chaos In The Nether World", others));
  assert.ok(!matchesSearch("Underworld Rumble", "Underworld Restaurant", ["The Rumble"]), "the words of two names don't add up");
  assert.ok(matchesSearch("I don't want to play as a matchmaker", "I Don’t Want To Play Matchmaker!"));
  assert.ok(matchesSearch("地府混江龙", "Underworld Rumble"), "a single word is left to the site's own search");
});

test("the English name shown: the main one, else the official one, else the first", () => {
  assert.equal(englishName([en("Chaos In The Nether World"), en("Jiang Long", { is_primary: true }), en("Underworld Rumble")], "Underworld Rumble"), "Underworld Rumble");
  assert.equal(englishName([en("Magpie Bridge"), en("Matchmaker!", { traits: ["official"] })], "Ojakgyoneun Silseumnida"), "Matchmaker!");
  assert.equal(englishName([{ language: "ko", title: "오작교" }], "오작교"), null);
});

test("a novel and its comic with one name are two titles", () => {
  assert.notEqual(nameKey("Overgeared", true), nameKey("Overgeared", false));
});
