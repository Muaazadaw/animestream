// node --test tests/   (Node 22.6+ strips the types itself)
import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanName, fillNames, wikiNames } from "../lib/manga/names.ts";
import { joinAnswers } from "../lib/manga/sources.ts";

const ch = (id: string, number: string, title: string | null = null) => ({ id, number, title, pages: 0, group: null, publishedAt: null });

test("a site's own numbering is taken off a name, and a name that was only that is none", () => {
  assert.equal(cleanName("Chapter 245: The Decisive Battle"), "The Decisive Battle");
  assert.equal(cleanName("Vol.3 Ch. 12.5 - Beach"), "Beach");
  for (const none of ["Chapter 5", "Group 2 Chapter 5", "12", " ", '""', null]) assert.equal(cleanName(none), null);
  for (const real of ["800 Lies", "8 Seconds Earlier", "26.Scenario Destroyer (1)", "Epithet", "Side Story 3", "〇△□", "?"]) assert.equal(cleanName(real), real);
});

test("numbered lists give each entry its number, across columns and volumes", () => {
  const page = `{{Numbered list|start=90|"Not a chapter"}}
| ChapterListCol1 = {{Numbered list|start=1
|{{nihongo|"Shinmen Takezō"|新免武蔵様|Shinmen Takezō Sama}}<ref>{{cite web|title=1|url=x}}</ref>
|{{Nihongo|"A [[Blood|Bloody]] ''Game''"|血遊び|Chi Asobi}}
}}
| ChapterListCol2 = {{#invoke:list|ordered|start=3
|"Left Behind" ({{lang|ja|残}})
}}`;
  assert.deepEqual(wikiNames(page), { "1": "Shinmen Takezō", "2": "A Bloody Game", "3": "Left Behind" });
});

test("bullets count only when they say their number", () => {
  const page = `| ChapterList =
*001. {{Nihongo|"Normanni"|北人|Norumanni}}
* Chapter 2: {{Nihongo|Hard Luck|ハ|H}}
*Days 3: "Nagumo"
* {{Nihongo|"The Brand"|烙印|Rakuin}}
*Bonus 4: "Extra"
* Chapter: 8–17
* 18–20`;
  assert.deepEqual(wikiNames(page), { "1": "Normanni", "2": "Hard Luck", "3": "Nagumo" });
});

test("reading stops where a sequel's numbers begin again", () => {
  const page = `| ChapterList =
# {{nihongo|"To You"|二|Ni}}
# {{nihongo|"That Day"|そ|So}}
| ChapterList = {{Numbered list|start=3|"Third"}}
| ChapterList = {{Numbered list|start=1|"Sequel"|"Two"|"Three"|"Four"}}`;
  assert.deepEqual(wikiNames(page), { "1": "To You", "2": "That Day", "3": "Third" });
});

test("a spin-off's names are not given to a series that only has ranges", () => {
  const page = `| ChapterList = 
* Chapter: 1–7
| ChapterList = 
* Chapters 8–17
| ChapterList = {{Numbered list|start=1|"Twin Blades of Reminiscence"|"Buried Fire"}}`;
  assert.deepEqual(wikiNames(page), {});
});

test("a list that says where it goes on from", () => {
  const page = `| ChapterList=
#<li value="18">{{nihongo|"Training Day"|修業開始|"Shūgyō kaishi"}}</li>
#{{nihongo-s|"The Emblem of Courage"|勇気の象徴|"Yūki no shōchō"}}
* 20: Miyamura (宮村, Miyamura)
* 21: {{Nihongo|"Now" and "Again"|今|Ima}}
* 22: "He Said "No""
* 23: "Superstar`;
  assert.deepEqual(wikiNames(page), {
    "18": "Training Day", "19": "The Emblem of Courage", "20": "Miyamura", "21": '"Now" and "Again"', "22": 'He Said "No"', "23": "Superstar",
  });
});

test("missing names come from the lookup, then another source; half chapters and Atsumaru lend none", () => {
  const filled = fillNames(
    {
      mangapill: [ch("a", "1", "Group 2 Chapter 1"), ch("b", "2"), ch("c", "2.5"), ch("d", "3"), ch("e", "4", "Its own")],
      mangakatana: [ch("f", "2", "Katana two"), ch("g", "2.5", "Half")],
      atsumaru: [ch("h", "3", "Paid three")],
    },
    { "1": "Official one", "2.5": "Another site's half", "4": "Official four" },
  );
  assert.deepEqual(filled.mangapill!.map((c) => c.title), ["Official one", "Katana two", null, null, "Its own"]);
  assert.deepEqual(filled.mangakatana!.map((c) => c.title), ["Katana two", "Half"]);
  assert.equal(filled.atsumaru![0].title, "Paid three");
});

test("names that arrive with a list of the same length are shown, and never lost to a later one without", () => {
  const bare = { mangapill: [ch("a", "1"), ch("b", "2")] };
  const named = { mangapill: [ch("a", "1", "One"), ch("b", "2", "Two")] };
  const titles = (s: ReturnType<typeof joinAnswers>) => s.mangapill!.map((c) => c.title);
  assert.deepEqual(titles(joinAnswers(bare, named)), ["One", "Two"]);
  assert.deepEqual(titles(joinAnswers(named, bare)), ["One", "Two"]);
  assert.deepEqual(titles(joinAnswers(named, { mangapill: [ch("a", "1"), ch("b", "2"), ch("c", "3")] })), ["One", "Two", null]);
});
