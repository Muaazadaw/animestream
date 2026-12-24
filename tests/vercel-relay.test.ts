import assert from "node:assert/strict";
import { test } from "node:test";
// @ts-expect-error: plain JavaScript, deployed on its own
import { POST } from "../vercel-relay/api/relay.js";

const ask = (body: unknown, key = "k".repeat(20)) =>
  POST(new Request("https://relay.test/", { method: "POST", headers: { "x-proxy-key": key }, body: JSON.stringify(body) })) as Promise<Response>;

test("the Vercel relay only answers with the key, and only for its three sites", async (t) => {
  const asked: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => (asked.push(url), new Response("x".repeat(5000), { status: 206, headers: { "content-range": "bytes 0-1023/9", "set-cookie": "a=b" } })));
  assert.equal((await ask({ url: "https://graphql.anilist.co" })).status, 401); // no key set on the server
  process.env.ANILIST_PROXY_KEY = "k".repeat(20);
  assert.equal((await ask({ url: "https://graphql.anilist.co" }, "wrong")).status, 401);
  for (const url of ["https://example.com/", "https://cdn.atsu.moe/static/pages/a/1.webp", "https://atsu.moe/static/posters/a.jpg", "https://graphql.anilist.co.example.com/", "https://evil.com/?https://atsu.moe/api/", "http://atsu.moe/api/x", undefined])
    assert.equal((await ask({ url })).status, 400, String(url));
  assert.deepEqual(asked, []);
  const video = await ask({ url: "https://ct.animeheaven.me/video.mp4?abc" });
  assert.equal(video.status, 206);
  assert.equal((await video.text()).length, 1024); // the start of the file, never the film
  assert.equal(video.headers.get("content-range"), "bytes 0-1023/9");
  assert.equal(video.headers.get("set-cookie"), null);
  assert.equal(video.headers.get("x-relay"), "1");
  delete process.env.ANILIST_PROXY_KEY;
});
