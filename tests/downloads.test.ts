import assert from "node:assert/strict";
import { test } from "node:test";
import { copiesOf, hasRoom, isStale, localMaster, localPlaylist, pickStreams, pictureToSave, placesToTry, sizeText, videoOrder } from "../lib/saved-rules.ts";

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

test("an episode comes from a server with the subtitles asked for, and the page's sound", () => {
  const s = (id: string, audio: string[], dubs?: number[]) => ({ id, audio, numbers: [1, 2], dubs });
  const servers = [s("strmcx-hsub", ["sub"]), s("reanime", ["sub", "dub"], [1]), s("reanime-hsub", ["sub"]), s("anipm", ["sub"])];
  assert.deepEqual(videoOrder(servers, 1, "sub", false), ["reanime-hsub", "reanime"]);
  assert.deepEqual(videoOrder(servers, 1, "sub", true), ["reanime", "reanime-hsub"]);
  assert.deepEqual(videoOrder(servers, 1, "dub", false), ["reanime"]);
  assert.deepEqual(videoOrder(servers, 2, "dub", false), []);
  assert.deepEqual(videoOrder(servers, 3, "sub", false), []);
});

test("a server whose list was late is still tried", () => {
  const rec = { kind: "episode", from: ["animotvslash-hsub"], audio: "sub" as const, soft: false };
  assert.deepEqual(placesToTry(rec), ["reanime-hsub", "animotvslash-hsub", "reanime", "animotvslash"]);
  assert.deepEqual(placesToTry({ ...rec, soft: true, src: "animotvslash" }), ["animotvslash", "reanime", "reanime-hsub", "animotvslash-hsub"]);
  assert.deepEqual(placesToTry({ ...rec, audio: "dub", from: ["reanime"] }), ["reanime"]);
  assert.deepEqual(placesToTry({ kind: "chapter", from: ["mp-1", "wc-1"], src: "wc-1" }), ["wc-1", "mp-1"]);
});

const MASTER = `#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="g",NAME="English",LANGUAGE="en",DEFAULT=YES,URI="en.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="g",NAME="Japanese",LANGUAGE="jpn",URI="ja.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=9000000,RESOLUTION=3840x2160,AUDIO="g"
4k.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080,CODECS="avc1.640028,mp4a.40.2",AUDIO="g"
/v/1080.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=640x360,AUDIO="g"
360.m3u8`;

test("the best picture up to 1080p is picked, with the right sound", () => {
  const got = pickStreams(MASTER, "https://a.test/x/master.m3u8", "ja")!;
  assert.equal(got.video, "https://a.test/v/1080.m3u8");
  assert.equal(got.audio, "https://a.test/x/ja.m3u8");
  assert.match(localMaster(got.info, true), /RESOLUTION=1920x1080,CODECS="avc1\.640028,mp4a\.40\.2",AUDIO="a"\nvideo\.m3u8/);
  assert.equal(pickStreams(MASTER, "https://a.test/x/master.m3u8")!.audio, "https://a.test/x/en.m3u8");
  assert.equal(pickStreams("#EXTM3U\n#EXTINF:4,\n1.ts\n#EXT-X-ENDLIST", "https://a.test/"), null);
});

test("a saved playlist only points at saved files", () => {
  const list = `#EXTM3U
#EXT-X-KEY:METHOD=AES-128,URI="k.bin",IV=0x1
#EXT-X-MAP:URI="init.mp4"
#EXTINF:4.5,
s1.ts?t=1
#EXTINF:3.5,
https://b.test/s2.ts
#EXT-X-ENDLIST`;
  const got = localPlaylist(list, "https://a.test/v/i.m3u8", "v");
  assert.deepEqual(got.files.map((f) => f.url), ["https://a.test/v/k.bin", "https://a.test/v/init.mp4", "https://a.test/v/s1.ts?t=1", "https://b.test/s2.ts"]);
  assert.equal(got.seconds, 8);
  assert.doesNotMatch(got.text, /https|k\.bin|init|s1|s2/);
  assert.match(got.text, /URI="v0",IV=0x1[\s\S]*URI="v1"[\s\S]*\nv2\n[\s\S]*\nv3\n/);
  assert.throws(() => localPlaylist(list.replace("#EXT-X-ENDLIST", ""), "https://a.test/", "v"), /whole/);
  assert.throws(() => localPlaylist(list.replace("AES-128", "SAMPLE-AES"), "https://a.test/", "v"), /locked/);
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
