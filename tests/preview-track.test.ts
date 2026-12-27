import assert from "node:assert/strict";
import { test } from "node:test";
import { previewTrack } from "../lib/preview-track.ts";

// As long as the real signed links are.
const link = (n: number) => `https://mayoi.co/api/hls?u=${"x".repeat(420)}${n}.webp&r=https%3A%2F%2Fa.example%2F&s=abc`;
const sheets = (n: number) => ({ urls: Array.from({ length: n }, (_, i) => link(i)), cols: 11, rows: 9, w: 160, h: 90, every: 5 });
const cues = (track?: string) => atob(track!.split(",")[1]).trim().split("\n\n").slice(1).map((c) => c.split("\n"));

test("each picture covers its own seconds, row by row, then on the next sheet", () => {
  const list = cues(previewTrack(sheets(3)));
  assert.equal(list.length, 297);
  assert.deepEqual(list[0], ["00:00:00.000 --> 00:00:05.000", `${link(0)}#xywh=0,0,160,90`]);
  assert.deepEqual(list[12], ["00:01:00.000 --> 00:01:05.000", `${link(0)}#xywh=160,90,160,90`]);
  assert.deepEqual(list[99], ["00:08:15.000 --> 00:08:20.000", `${link(1)}#xywh=0,0,160,90`]);
});

test("a long film's list stays short enough for the player, without gaps", () => {
  const track = previewTrack(sheets(16));
  // The player's own rule for this address; breaking it stops the video itself.
  assert.ok(track!.length <= 512_000 && /^data:text\/vtt;base64,[A-Za-z0-9+/]*={0,2}$/.test(track!));
  const list = cues(track);
  for (let i = 1; i < list.length; i++) assert.equal(list[i][0].slice(0, 12), list[i - 1][0].slice(-12));
  assert.ok(list.at(-1)![0].slice(-12) >= "02:12:00.000");
  assert.equal(previewTrack(sheets(16), 1000), undefined);
});
