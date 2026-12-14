// node --test tests/   (Node 22.6+ strips the types itself)
import assert from "node:assert/strict";
import { test } from "node:test";
import { fromBase64, toBase64, validPictureData } from "../lib/base64.ts";

const bytes = (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + 7) & 255);

test("a picture of any size survives the round trip", () => {
  // 24576 is one piece: just under, exactly, and over it (the sizes where padding went wrong).
  for (const n of [1, 2, 3, 24_575, 24_576, 24_577, 49_152, 83_836, 500_003]) {
    const original = bytes(n);
    const b64 = toBase64(original);
    assert.ok(validPictureData(b64), `${n} bytes: ${b64.length} characters`);
    assert.deepEqual(new Uint8Array(fromBase64(b64)), original, `${n} bytes`);
    // The stored form must be plain base64, which is what the browser and Node decode too.
    assert.equal(Buffer.from(b64, "base64").length, n);
  }
});

test("base64 with padding in the middle is refused, not decoded into a broken picture", () => {
  const padded = `${toBase64(bytes(24_576))}=${toBase64(bytes(24_576)).slice(0, -1)}`;
  assert.ok(padded.includes("==") || padded.includes("="));
  assert.equal(validPictureData(padded), false);
  assert.equal(validPictureData("abc"), false);
  assert.equal(validPictureData(""), false);
  assert.equal(validPictureData(undefined), false);
  assert.equal(validPictureData("/9j/4AAQSkZJRg=="), true);
});
