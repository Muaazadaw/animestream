// AniList GraphQL proxy for the Mayoi Worker, as a plain Node server (hosted on Render).
//
// The site runs on Cloudflare Workers, whose shared egress IPs AniList blocks
// ("You have been manually blocked"), so its AniList requests come here and are
// forwarded to graphql.anilist.co. (This used to run on Vercel: see api/anilist.js.)
//
// POST /
//   body:    the GraphQL { query, variables } payload
//   header:  authorization: Bearer <AniList token>   (forwarded as-is)
//   header:  x-proxy-key: <ANILIST_PROXY_KEY>        (required)
// GET /      a health check; the Worker calls it every few minutes so Render's
//            free plan doesn't put the service to sleep.
//
// GET /fetch?u=<url>&r=<referer>  (header: x-proxy-key)
//   Fetches one of the handful of hosts (RELAY_HOSTS) that refuse Cloudflare Workers'
//   shared egress: they answer 403 or "rate limit exceeded" to any Worker request, but
//   play fine for an ordinary server. Only HLS playlists live on these hosts, and the
//   Worker hands the bytes back unchanged. This is also what lets AniPM's beta.cno.to
//   and KickAssAnime's master playlists load at all.
//
// An optional second way out: UPSTREAM_PROXY="host:port:user:pass" (an ordinary HTTP proxy, e.g. a
// residential one). AniList requests then alternate between this server's own IP and the proxy's, each with
// its own rate-limit allowance, and the hosts that refuse datacenter addresses (MangaFire, Atsumaru) are
// fetched through the proxy. Without it everything goes out directly, as before.
//
// AniList rate-limits per IP (90 requests/minute) and answers 429 when a burst
// exceeds it. Every Worker request shares this proxy's IP, so a short burst is
// retried here with backoff instead of being handed to the user.

import { createServer } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { makeAnimeHeaven } from "./aheaven.mjs";

// The optional upstream proxy (see above). `undici` is loaded only if it's installed, so a missing package or a
// bad value just leaves the proxy off instead of stopping the server.
let proxyAgent = null;
let proxyFetch = null;
if (process.env.UPSTREAM_PROXY) {
  try {
    const undici = await import("undici");
    const [host, port, user, ...rest] = process.env.UPSTREAM_PROXY.trim().split(":");
    proxyAgent = new undici.ProxyAgent({
      uri: `http://${host}:${port}`,
      token: "Basic " + Buffer.from(`${user}:${rest.join(":")}`).toString("base64"),
    });
    proxyFetch = undici.fetch;
    console.log("[anilist-proxy] upstream proxy on");
  } catch (e) {
    console.log("[anilist-proxy] upstream proxy unavailable:", String(e).slice(0, 100));
  }
}

const ENDPOINT = "https://graphql.anilist.co";
const MAX_ATTEMPTS = 4;
const MAX_WAIT_MS = 4000;
const MAX_BODY = 200_000;

// AniList allows this one IP 30 requests a minute, and every site visitor shares it. Identical
// queries (several users, several Worker isolates) therefore share a single upstream request
// and a short cache, instead of each spending one of the 30. A 429 pauses every request, not
// just its own retry, so a burst can't keep hammering while AniList is counting down.
const POST_CACHE_MAX = 400;
const POST_CACHE_TTL_MS = 5 * 60_000;
const POST_CACHE_MAX_CHARS = 500_000;
const postCache = new Map();
const postInflight = new Map();
// Each way out (this server's own address, and the proxy's if there is one) is a "lane" with its own gate.
// The direct lane is the fast one (the proxy adds a few seconds), so it takes every request until it has used
// up its share of AniList's per-minute allowance; the proxy's own allowance takes the overflow.
const lanes = [{ name: "direct", busyUntil: 0, hits: [], fetch: (u, i) => fetch(u, i) }];
if (proxyAgent) lanes.push({ name: "proxy", busyUntil: 0, hits: [], fetch: (u, i) => proxyFetch(u, { ...i, dispatcher: proxyAgent }) });
// How many AniList requests one lane sends per minute before the next lane takes over: AniList's normal limit is
// 90 a minute per address. If AniList is enforcing less (it has dropped to 30 for days), the first 429 pulls a lane's
// budget down to what it had managed, and it creeps back up by 10 each quiet minute.
const LANE_BUDGET = Number(process.env.ANILIST_LANE_BUDGET) || 90;
for (const l of lanes) Object.assign(l, { budget: LANE_BUDGET, raisedAt: 0, limitedAt: 0 });

const used = (lane) => {
  const cut = Date.now() - 60_000;
  lane.hits = lane.hits.filter((t) => t > cut);
  return lane.hits.length;
};

/** The first lane that isn't cooling off and has room in this minute; else the one with the most room. */
function pickLane() {
  const now = Date.now();
  for (const l of lanes) {
    if (l.budget < LANE_BUDGET && now - l.limitedAt > 60_000 && now - l.raisedAt > 60_000) {
      l.budget = Math.min(LANE_BUDGET, l.budget + 10);
      l.raisedAt = now;
    }
    if (l.busyUntil <= now && used(l) < l.budget) return l;
  }
  const sooner = (a, b) => (a.busyUntil !== b.busyUntil ? (a.busyUntil < b.busyUntil ? a : b) : used(a) <= used(b) ? a : b);
  return lanes.reduce(sooner);
}

// Hosts only the relay may fetch, because they turn Cloudflare Workers away. Playlists are a
// few KB; the cap keeps a stray big file from draining the free plan's bandwidth.
// KickAssAnime rotates its manifest host (bl., hls. …) but its segments stay on bl1.* hosts,
// which the Worker fetches itself.
// Atsumaru (manga): its API and image server answer 403 to Cloudflare Workers.
// s4.anilist.co (covers, banners, avatars) answers 403 to Workers, so /api/cover fetches it here.
const RELAY_HOSTS = ["beta.cno.to", "atsu.moe", "cdn.atsu.moe", "mangafire.to", "s4.anilist.co"];
// MangaFire's page CDN (o48.mfcdn3.xyz …) blocks Cloudflare Workers; its covers (s.mfcdn.nl)
// don't, but both are the same family and pages come through the relay when needed.
const RELAY_MANGAFIRE = /(^|\.)mfcdn\d*\.(?:xyz|nl|com|net)$/i;
const RELAY_KICKASS = /(^|\.)krussdomi\.com$/i;
const RELAY_KICKASS_SEGMENTS = /^bl1[^.]*\./i;
const RELAY_MAX_BYTES = 4 * 1024 * 1024;
// Hosts that refuse datacenter addresses (this server's included): fetched through the proxy when there is one.
const PROXY_ONLY = /(^|\.)(?:mangafire\.to|mfcdn\d*\.(?:xyz|nl|com|net)|atsu\.moe)$/i;
const RELAY_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

// AnimeHeaven's search → episode → video-file chain, done here in one go (see aheaven.mjs).
// Its own connection pool, kept open for a minute: each lookup then reuses the connections the one before opened
// (AnimeHeaven and its video servers), instead of paying for a fresh TLS handshake to each every time.
let heavenFetch = (u, i) => fetch(u, i);
try {
  const undici = await import("undici");
  const pool = new undici.Agent({ keepAliveTimeout: 60_000, keepAliveMaxTimeout: 600_000, connections: 24 });
  heavenFetch = (u, i) => undici.fetch(u, { ...i, dispatcher: pool });
} catch {
  // undici isn't installed: the built-in fetch is used
}
const animeHeaven = makeAnimeHeaven({ direct: heavenFetch, viaProxy: proxyAgent ? (u, i) => lanes[1].fetch(u, i) : null });

/** Compares a secret in constant time (so the time a wrong guess takes says nothing about how close it was). */
const keyOk = (given, key) => typeof given === "string" && given.length === key.length && timingSafeEqual(Buffer.from(given), Buffer.from(key));

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** How long AniList asked us to wait, in ms. */
function waitHint(res, attempt) {
  const retryAfter = Number(res.headers.get("retry-after"));
  if (Number.isFinite(retryAfter) && retryAfter > 0) return retryAfter * 1000;
  const reset = Number(res.headers.get("x-ratelimit-reset"));
  if (Number.isFinite(reset) && reset > 0) {
    const ms = reset * 1000 - Date.now();
    if (ms > 0) return ms;
  }
  return 400 * attempt; // 400, 800, 1200 if AniList says nothing
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, { "Content-Type": "application/json", ...headers });
  res.end(typeof body === "string" ? body : JSON.stringify(body));
}

/** The request body as text, or null if it's too large. */
async function readBody(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function forward(body, auth) {
  // Only public reads are shared: personal queries and mutations must reach AniList every time.
  const cacheable = !auth && !body.includes("mutation");
  const key = `${auth ?? ""}\n${body}`;
  const hit = cacheable ? postCache.get(key) : undefined;
  if (hit && Date.now() - hit.at < POST_CACHE_TTL_MS) {
    // Refresh the insertion order so the cache behaves as a small LRU.
    postCache.delete(key);
    postCache.set(key, hit);
    return hit.answer;
  }
  const running = postInflight.get(key);
  if (running) return running;
  const job = sendUpstream(body, auth).then((answer) => {
    if (cacheable && answer.status === 200) {
      const text = typeof answer.body === "string" ? answer.body : "";
      if (text.length <= POST_CACHE_MAX_CHARS) {
        postCache.set(key, { at: Date.now(), answer });
        while (postCache.size > POST_CACHE_MAX) postCache.delete(postCache.keys().next().value);
      }
    }
    return answer;
  });
  postInflight.set(key, job);
  try {
    return await job;
  } finally {
    postInflight.delete(key);
  }
}

async function sendUpstream(body, auth) {
  const headers = {
    "Content-Type": "application/json",
    Accept: "application/json",
    "User-Agent": "Mayoi/1.0 (+https://mayoi.co)",
    ...(auth ? { Authorization: auth } : {}),
  };
  let failure = null;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    // Another request just hit the rate limit on every lane: let the soonest wait finish first.
    const lane = pickLane();
    lane.hits.push(Date.now());
    const gate = lane.busyUntil - Date.now();
    if (gate > 0) await sleep(Math.min(gate, MAX_WAIT_MS) + Math.floor(Math.random() * 200));
    try {
      const upstream = await lane.fetch(ENDPOINT, { method: "POST", headers, body, signal: AbortSignal.timeout(15_000) });
      // 429 (rate limited) and 5xx (AniList briefly down) are worth retrying.
      if ((upstream.status === 429 || upstream.status >= 500) && attempt < MAX_ATTEMPTS) {
        await upstream.body?.cancel();
        const wait = Math.min(waitHint(upstream, attempt), MAX_WAIT_MS);
        if (upstream.status === 429) {
          lane.busyUntil = Math.max(lane.busyUntil, Date.now() + wait);
          // What this lane had managed in the last minute is about what AniList allows it right now.
          lane.budget = Math.max(10, Math.min(lane.budget, used(lane) - 1));
          lane.limitedAt = Date.now();
        }
        console.log(`[anilist-proxy] ${lane.name} ${upstream.status}, retrying in ${Math.round(wait)}ms (attempt ${attempt})`);
        failure = null;
        // The other lane may be free right now: no need to wait for this one.
        if (lanes.some((l) => l !== lane && l.busyUntil <= Date.now())) continue;
        await sleep(wait);
        continue;
      }
      const out = { "Content-Type": upstream.headers.get("content-type") ?? "application/json", "x-anilist-lane": lane.name };
      const left = upstream.headers.get("x-ratelimit-remaining");
      if (left) out["x-anilist-ratelimit-remaining"] = left;
      return { status: upstream.status, body: await upstream.text(), headers: out };
    } catch (e) {
      failure = e;
      // A lane that can't connect (the proxy is down) sits out for a minute.
      if (lane.name === "proxy") lane.busyUntil = Date.now() + 60_000;
      if (attempt === MAX_ATTEMPTS) break;
      await sleep(lane.name === "proxy" ? 0 : 400 * attempt);
    }
  }
  if (failure) return { status: 502, body: { error: `AniList request failed: ${String(failure)}` } };
  return { status: 503, body: { error: "AniList is rate-limiting the proxy. Try again in a minute.", retryable: true } };
}

/** One of the Worker-blocked hosts, fetched from Render's IP instead. */
async function relay(url, referer, range) {
  let target;
  try {
    target = new URL(url);
  } catch {
    return { status: 400, body: { error: "Bad url" } };
  }
  const kickass = RELAY_KICKASS.test(target.hostname) && !RELAY_KICKASS_SEGMENTS.test(target.hostname);
  if (target.protocol !== "https:" || (!RELAY_HOSTS.includes(target.hostname) && !kickass && !RELAY_MANGAFIRE.test(target.hostname)))
    return { status: 400, body: { error: "Host not allowed" } };

  const headers = {
    "User-Agent": RELAY_UA,
    Accept: "*/*",
    ...(referer ? { Referer: referer, Origin: new URL(referer).origin } : {}),
    ...(range ? { Range: range } : {}),
  };
  let failure = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const viaProxy = proxyAgent && PROXY_ONLY.test(target.hostname) && attempt === 1;
      // Through the proxy first for those hosts; the direct address only if that fails or answers 403.
      let upstream = await (viaProxy ? lanes[1].fetch(target.href, { headers, signal: AbortSignal.timeout(25_000) }).catch(() => null) : null);
      if (!upstream || upstream.status === 403) upstream = await fetch(target.href, { headers, signal: AbortSignal.timeout(20_000) });
      const bytes = Buffer.from(await upstream.arrayBuffer());
      if (bytes.length > RELAY_MAX_BYTES) return { status: 502, body: { error: "Response too large" } };
      const out = {
        "Content-Type": upstream.headers.get("content-type") ?? "application/octet-stream",
        "Cache-Control": "private, max-age=60",
      };
      for (const h of ["content-range", "accept-ranges"]) {
        const v = upstream.headers.get(h);
        if (v) out[h] = v;
      }
      if (upstream.ok || upstream.status === 206) return { status: upstream.status, body: bytes, headers: out };
      if ((upstream.status === 429 || upstream.status >= 500) && attempt < 3) {
        await sleep(500 * attempt);
        continue;
      }
      return { status: upstream.status, body: bytes.length ? bytes : { error: `Upstream ${upstream.status}` } };
    } catch (e) {
      failure = e;
      if (attempt === 3) break;
      await sleep(500 * attempt);
    }
  }
  return { status: 502, body: { error: `Fetch failed: ${String(failure)}` } };
}

createServer(async (req, res) => {
  try {
    if (req.method === "GET" || req.method === "HEAD") {
      const asked = new URL(req.url, "http://relay").searchParams;
      if (asked.has("u")) {
        const key = process.env.ANILIST_PROXY_KEY;
        if (!key) return send(res, 500, { error: "ANILIST_PROXY_KEY is not set" });
        if (!keyOk(req.headers["x-proxy-key"], key)) return send(res, 401, { error: "Unauthorized" });
        const out = await relay(asked.get("u"), asked.get("r") ?? "", req.headers.range);
        if (Buffer.isBuffer(out.body)) {
          res.writeHead(out.status, out.headers ?? { "Content-Type": "application/octet-stream" });
          return res.end(out.body);
        }
        return send(res, out.status, out.body);
      }
      return send(res, 200, { ok: true, service: "anilist-proxy", upstreamProxy: !!proxyAgent });
    }
    if (req.method !== "POST") return send(res, 405, { error: "POST only" });

    const key = process.env.ANILIST_PROXY_KEY;
    if (!key) return send(res, 500, { error: "ANILIST_PROXY_KEY is not set" });
    if (!keyOk(req.headers["x-proxy-key"], key)) return send(res, 401, { error: "Unauthorized" });

    const body = await readBody(req);
    if (body === null) return send(res, 413, { error: "Payload too large" });

    // AnimeHeaven lookups (a different job from the AniList forwarding below).
    if (req.url === "/aheaven") {
      let ask;
      try {
        ask = JSON.parse(body);
      } catch {
        return send(res, 400, { error: "Bad JSON" });
      }
      const titles = Array.isArray(ask.titles) ? ask.titles.filter((t) => typeof t === "string" && t.length < 200).slice(0, 6) : [];
      if (!titles.length) return send(res, 400, { error: "No titles" });
      if (ask.op === "episodes") return send(res, 200, await animeHeaven.episodes(titles));
      if (ask.op === "resolve" && Number.isFinite(Number(ask.episode))) return send(res, 200, await animeHeaven.resolve(titles, Number(ask.episode), typeof ask.show === "string" ? ask.show : undefined));
      return send(res, 400, { error: "Unknown op" });
    }

    const out = await forward(body, req.headers.authorization);
    send(res, out.status, out.body, out.headers);
  } catch (e) {
    if (!res.headersSent) send(res, 500, { error: String(e) });
  }
}).listen(Number(process.env.PORT) || 10000, () => console.log("[anilist-proxy] listening"));
