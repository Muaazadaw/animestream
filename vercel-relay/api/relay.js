// A second free way out for the relay on Render (anilist-proxy/server.mjs), which sends its overflow here before
// it uses the paid proxy. It only makes one request and hands the answer back; what goes here, and in which
// order of priority, is decided there.
//
// POST /  { url, method?, headers?, body? }  (header: x-proxy-key, the same ANILIST_PROXY_KEY as on Render)
// GET  /  whether each site answers this server (kept 5 minutes, so it can't be used to flood them)
//
// Manga pages must never come through here: they would use up the free plan's traffic, which is what got an
// earlier project disabled.

import { timingSafeEqual } from "node:crypto";

const ALLOWED = [/^https:\/\/graphql\.anilist\.co\/?$/, /^https:\/\/atsu\.moe\/(?:api|collections)\//, /^https:\/\/(?:[a-z0-9]+\.)?animeheaven\.me\//];
const PASS = ["content-type", "content-range", "retry-after", "x-ratelimit-remaining", "x-ratelimit-reset"];
const MAX_BYTES = 4_000_000;
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

// `x-relay` tells Render the answer is the site's own, not an error page of Vercel's.
const answer = (status, body, headers = {}) => new Response(body, { status, headers: { "x-relay": "1", "cache-control": "no-store", ...headers } });
const fail = (status, error) => answer(status, JSON.stringify({ error }), { "content-type": "application/json" });

function keyOk(given) {
  const key = process.env.ANILIST_PROXY_KEY;
  return !!key && !!given && given.length === key.length && timingSafeEqual(Buffer.from(given), Buffer.from(key));
}

/** Up to `max` bytes of the answer; the rest isn't downloaded. */
async function read(res, max) {
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body ?? []) {
    chunks.push(chunk);
    if ((size += chunk.length) >= max) break;
  }
  return Buffer.concat(chunks).subarray(0, max);
}

export async function POST(req) {
  if (!keyOk(req.headers.get("x-proxy-key"))) return new Response("Unauthorized", { status: 401 });
  const ask = await req.json().catch(() => null);
  if (!ALLOWED.some((a) => a.test(ask?.url ?? ""))) return fail(400, "Host not allowed");
  try {
    const res = await fetch(ask.url, { method: ask.method ?? "GET", headers: ask.headers, body: ask.body, signal: AbortSignal.timeout(20_000) });
    // Only the start of a video is ever wanted (to see that it is one).
    const max = /\/video\.mp4\?/.test(ask.url) ? 1024 : MAX_BYTES;
    const body = await read(res, max);
    if (body.length >= MAX_BYTES) return fail(502, "Response too large");
    return answer(res.status, body, Object.fromEntries(PASS.flatMap((h) => (res.headers.get(h) ? [[h, res.headers.get(h)]] : []))));
  } catch (e) {
    return fail(502, `Fetch failed: ${String(e).slice(0, 80)}`);
  }
}

export async function GET() {
  const status = (url, init) =>
    fetch(url, { ...init, signal: AbortSignal.timeout(8_000) }).then(async (r) => (await r.body?.cancel(), r.status), () => 0);
  const [anilist, atsumaru, animeheaven] = await Promise.all([
    status("https://graphql.anilist.co", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: '{"query":"{Media(id:21){id}}"}' }),
    status("https://atsu.moe/collections/manga/documents/search?q=solo&query_by=title&per_page=1", { headers: { "User-Agent": UA, Referer: "https://atsu.moe/" } }),
    status("https://animeheaven.me/", { headers: { "User-Agent": UA } }),
  ]);
  return Response.json({ keySet: !!process.env.ANILIST_PROXY_KEY, anilist, atsumaru, animeheaven }, { headers: { "cache-control": "public, s-maxage=300" } });
}
