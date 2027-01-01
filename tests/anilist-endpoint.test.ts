import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
// The real Vercel helper, so the two sides can't drift apart.
import { POST } from "../vercel-relay/api/relay.js";

const real = globalThis.fetch;
const KEY = "k".repeat(20);
afterEach(() => {
  globalThis.fetch = real;
  for (const name of ["ANILIST_PROXY_URL", "ANILIST_PROXY_KEY", "VERCEL_RELAY_URL"]) delete process.env[name];
});

const page = (status: number) => new Response("<title>Just a moment...</title>", { status, headers: { "content-type": "text/html" } });
const json = (status: number, body: unknown) => Response.json(body, { status });

let run = 0;
/** A fresh copy of the module (it remembers that Render failed), with `render` and maybe `vercel` played by the test. */
async function setup(render: (init: RequestInit) => Response | Promise<Response>, vercel?: () => Response) {
  Object.assign(process.env, { ANILIST_PROXY_URL: "https://render.test/", ANILIST_PROXY_KEY: KEY, VERCEL_RELAY_URL: "https://vercel.test" });
  const asked: string[] = [];
  const anilist: RequestInit[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    const host = new URL(url).hostname;
    asked.push(host);
    if (host === "render.test") return render(init);
    if (host === "vercel.test") return vercel ? vercel() : POST(new Request(url, init));
    anilist.push(init);
    return json(200, { data: { Media: { id: 21 } } });
  }) as typeof fetch;
  const { askAniList } = (await import(`../lib/anilist-endpoint.ts?${run++}`)) as typeof import("../lib/anilist-endpoint");
  return { askAniList, asked, anilist };
}

test("a check in front of Render: Vercel asks, and Render is left alone for a while", async () => {
  const { askAniList, asked, anilist } = await setup(() => page(429));
  const { res, via } = await askAniList('{"query":"q"}', { token: "t", timeoutMs: 1000 });
  assert.equal(via, "vercel");
  assert.deepEqual(await res.json(), { data: { Media: { id: 21 } } });
  assert.equal(anilist[0].body, '{"query":"q"}');
  const sent = new Headers(anilist[0].headers);
  assert.equal(sent.get("authorization"), "Bearer t");
  assert.equal(sent.get("x-proxy-key"), null);
  await askAniList("{}", { timeoutMs: 1000 });
  assert.deepEqual(asked, ["render.test", "vercel.test", "graphql.anilist.co", "vercel.test", "graphql.anilist.co"]);
});

test("Render asleep or gone: Vercel asks", async () => {
  const hangs = await setup((init) => new Promise((_, no) => init.signal!.addEventListener("abort", () => no(init.signal!.reason))));
  assert.equal((await hangs.askAniList("{}", { timeoutMs: 50 })).res.status, 200);
  const gone = await setup(() => Promise.reject(new TypeError("fetch failed")));
  assert.equal((await gone.askAniList("{}", { timeoutMs: 1000 })).via, "vercel");
});

test("our own server saying AniList is busy is the answer: it has asked Vercel already", async () => {
  const { askAniList, asked } = await setup(() => json(503, { error: "busy" }));
  const { res, via } = await askAniList("{}", { timeoutMs: 1000 });
  assert.deepEqual([res.status, via, asked], [503, "render", ["render.test"]]);
});

test("Vercel refusing us reads as busy, never as a wrong AniList login", async () => {
  for (const no of [() => new Response("Unauthorized", { status: 401 }), () => page(402)]) {
    const { askAniList } = await setup(() => page(502), no);
    assert.equal((await askAniList("{}", { timeoutMs: 1000 })).res.status, 503);
  }
});

test("without a backup it is as before: Render's answer, or straight to AniList", async () => {
  const { askAniList } = await setup(() => page(502));
  delete process.env.VERCEL_RELAY_URL;
  assert.deepEqual([(await askAniList("{}", { timeoutMs: 1000 })).res.status], [502]);
  delete process.env.ANILIST_PROXY_URL;
  assert.equal((await askAniList("{}", { timeoutMs: 1000 })).via, "direct");
});
