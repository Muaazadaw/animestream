// node --test tests/   (Node 22.6+ strips the types itself)
import assert from "node:assert/strict";
import { test } from "node:test";
import { isMangaCover } from "../lib/manga/cover-url.ts";

test("every proxied source's covers are kept in Redis", () => {
  for (const url of [
    "https://rx.resmk.org/covers/5f1a2b3c4d5e6f708192a3b4.webp", // MangaBuddy
    "https://mangakatana.com/imgs/cover/200x281/22912.jpg", // MangaKatana
    "https://cdn.readdetectiveconan.com/file/mangapill/i/2085.jpeg", // MangaPill
    "https://atsu.moe/static/posters/7f3c9a1e/medium.webp", // Atsumaru
    "https://s.mfcdn.nl/9b/3f/9b3f6c1a2e@200.jpg", // MangaFire
    "https://cdn4.sags2mobile.com/thumb/solo-leveling.webp", // MangaBuddy UK
    "https://temp.compsci88.com/cover/normal/01J76XYZ.webp", // WeebCentral
  ])
    assert.ok(isMangaCover(url), url);
});

test("chapter pages, from the same hosts too, are not", () => {
  for (const url of [
    "https://rx.resmk.org/r/p/5f1a2b3c/12/01.jpg", // MangaBuddy
    "https://i1.mangakatana.com/token/4a7c2e9f/22912/c001/01.jpg", // MangaKatana
    "https://cdn.readdetectiveconan.com/file/mangap/2085/10001000/1.jpeg", // MangaPill
    "https://cdn.atsu.moe/static/pages/7f3c9a1e/1/01.webp", // Atsumaru
    "https://k99.mfcdn1.xyz/mf/9b3f6c1a/1/01.jpg", // MangaFire
    "https://cdn4.sags2mobile.com/solo-leveling/12/01.webp", // MangaBuddy UK
    "not a url",
  ])
    assert.ok(!isMangaCover(url), url);
});
