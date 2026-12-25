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
// Two optional other ways out, for when this server's own address is full or refused:
// - VERCEL_RELAY_URL: the free Vercel project in vercel-relay/, for AniList first and AnimeHeaven second.
//   Never pictures: they would use up its free traffic.
// - UPSTREAM_PROXY="host:port:user:pass": a paid proxy, by the megabyte (an ordinary HTTP one, e.g. residential).
//   Atsumaru only, because it refuses both of the others; nothing else may use it. PAID_MB_PER_DAY is where it
//   stops for the day, and GET / says how much went through it. The count is kept by the site (SITE_URL), so a
//   restart of this server doesn't start the day again.
//
// AniList rate-limits per IP (30 to 90 requests/minute) and answers 429 when a burst
// exceeds it. Every Worker request shares this proxy's IP, so a short burst is
// retried here with backoff instead of being handed to the user.

import { createServer } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { makeAnimeHeaven } from "./aheaven.mjs";

// The optional upstream proxy (see above). `undici` is loaded only if it's installed, so a missing package or a
// bad value just leaves the proxy off instead of stopping the server.
let paidFetch = null;
// What went through it today, measured on its connections: that is what gets billed (compressed, with the TLS handshakes).
// 30 a day at most, whatever is set: even a 31-day month stays under 1 GB.
const PAID_LIMIT = Math.min(Number(process.env.PAID_MB_PER_DAY) || 30, 30) * 1e6;
const KEPT_FOR_LISTS = 5e6;
const paid = { day: "", lists: 0, pictures: 0, requests: 0 };
const paidSockets = new Map(); // connection → { kind, seen: its bytes already counted }
/** Bytes used today. */
function paidToday() {
  const day = new Date().toISOString().slice(0, 10);
  for (const [socket, s] of paidSockets) {
    const now = socket.bytesRead + socket.bytesWritten;
    paid[s.kind] += now - s.seen;
    s.seen = now;
    if (socket.destroyed) paidSockets.delete(socket);
  }
  if (paid.day !== day) Object.assign(paid, { day, lists: 0, pictures: 0, requests: 0 });
  return paid.lists + paid.pictures;
}
/** The count the site has. Until it has said what today's is, nothing may be bought. */
let saved = null;
/** Adds what was used since the last time to the site's count, and takes over the whole of it (after a restart: what was used before). */
async function savePaid() {
  if (!paidFetch) return;
  paidToday();
  const { day, lists, pictures } = paid;
  const had = saved?.day === day ? saved : { lists: 0, pictures: 0 };
  if (saved && lists === had.lists && pictures === had.pictures) return;
  const res = await fetch(`${process.env.SITE_URL || "https://mayoi.co"}/api/relay-paid`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-proxy-key": process.env.ANILIST_PROXY_KEY ?? "" },
    body: JSON.stringify({ day, lists: lists - had.lists, pictures: pictures - had.pictures }),
    signal: AbortSignal.timeout(8_000),
  });
  if (!res.ok) throw new Error(`the site answered ${res.status}`);
  const all = await res.json();
  if (paid.day === day) Object.assign(paid, { lists: paid.lists + all.lists - lists, pictures: paid.pictures + all.pictures - pictures });
  saved = all;
}
const trySave = () => savePaid().catch((e) => console.log("[anilist-proxy] paid count not saved:", String(e).slice(0, 100)));
/** Whether today's allowance has room. A chapter's pictures are far bigger than its lists, so they stop 5 MB earlier and the lists still work. */
const canPay = (kind) => !!paidFetch && !!saved && paidToday() < PAID_LIMIT - (kind === "pictures" ? KEPT_FOR_LISTS : 0);
if (process.env.UPSTREAM_PROXY) {
  try {
    const undici = await import("undici");
    const [host, port, user, ...rest] = process.env.UPSTREAM_PROXY.trim().split(":");
    // One each for lists and pictures, so their bytes can be told apart.
    const agentFor = (kind) =>
      new undici.ProxyAgent({
        uri: `http://${host}:${port}`,
        token: "Basic " + Buffer.from(`${user}:${rest.join(":")}`).toString("base64"),
        // A lookup is several requests in a row: a connection that stays open saves a 5 KB handshake each time.
        keepAliveTimeout: 60_000,
        clientFactory: (origin, opts) =>
          new undici.Pool(origin, {
            ...opts,
            connect: (o, done) =>
              opts.connect(o, (err, socket) => {
                if (socket) paidSockets.set(socket, { kind, seen: 0 });
                done(err, socket);
              }),
          }),
      });
    const agents = { lists: agentFor("lists"), pictures: agentFor("pictures") };
    paidFetch = (kind, url, init) => {
      paid.requests++;
      return undici.fetch(url, { ...init, dispatcher: agents[kind] });
    };
    console.log("[anilist-proxy] upstream proxy on");
  } catch (e) {
    console.log("[anilist-proxy] upstream proxy unavailable:", String(e).slice(0, 100));
  }
}

await trySave();
setInterval(trySave, 10_000).unref();
// Render stops a server this way, for a new version too.
process.on("SIGTERM", () => trySave().then(() => process.exit(0)));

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
// Each way out (this server's own address, and Vercel's if that is set up) is a "lane" with its own gate.
// The direct lane is the fast one, so it takes every request until it has used up its share of AniList's
// per-minute allowance; Vercel's own allowance takes the overflow. The paid proxy never does.
const lanes = [{ name: "direct", busyUntil: 0, hits: [], fetch: (u, i) => fetch(u, i) }];
const VERCEL = (process.env.VERCEL_RELAY_URL ?? "").trim();
/** One request made by the Vercel project. Throws when Vercel itself answers (project disabled, wrong key), not the site. */
async function vercelFetch(url, { method, headers, body, signal } = {}) {
  const res = await fetch(VERCEL, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-proxy-key": process.env.ANILIST_PROXY_KEY ?? "" },
    body: JSON.stringify({ url, method, headers, body }),
    signal,
  });
  if (res.headers.get("x-relay")) return res;
  await res.body?.cancel();
  throw new Error(`Vercel relay answered ${res.status}`);
}
const vercelLane = VERCEL ? { name: "vercel", busyUntil: 0, hits: [], fetch: vercelFetch } : null;
if (vercelLane) lanes.push(vercelLane);
// How many AniList requests one lane sends per minute before the next lane takes over: AniList says 30 a minute per
// address now (90 in better times: set ANILIST_LANE_BUDGET then). If it allows less, the first 429 pulls a lane's
// budget down to what it had managed, and it creeps back up by 10 each quiet minute.
const LANE_BUDGET = Number(process.env.ANILIST_LANE_BUDGET) || 30;
for (const l of lanes) Object.assign(l, { budget: LANE_BUDGET, raisedAt: 0, limitedAt: 0 });

const used = (lane) => {
  const cut = Date.now() - 60_000;
  lane.hits = lane.hits.filter((t) => t > cut);
  return lane.hits.length;
};

// Vercel requests a minute, AniList's included, beyond which AnimeHeaven stays away from it, so AniList always has room.
const VERCEL_SHARE = 30;
const vercelOther = { hits: [] };

/** An AnimeHeaven address through Vercel, or null when that's off, down, or being kept free for AniList. */
async function viaVercel(url, init) {
  if (!vercelLane || vercelLane.busyUntil > Date.now() || refusedUntil.get("vercel animeheaven.me") > Date.now() || used(vercelLane) + used(vercelOther) >= VERCEL_SHARE) return null;
  vercelOther.hits.push(Date.now());
  return vercelFetch(url, init).catch((e) => {
    // A slow AnimeHeaven only loses Vercel for itself; AniList is kept off it only when Vercel itself is down.
    if (e?.name === "TimeoutError") refusedUntil.set("vercel animeheaven.me", Date.now() + 60_000);
    else vercelLane.busyUntil = Date.now() + 60_000;
    return null;
  });
}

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
// MangaBuddy's cover host (rx.<domain>/covers/…): the Worker is refused or slowed there, so covers come through here.
const RELAY_BUDDY_COVER = /^rx\.[a-z0-9-]+\.[a-z]{2,6}$/i;
const RELAY_KICKASS = /(^|\.)krussdomi\.com$/i;
const RELAY_KICKASS_SEGMENTS = /^bl1[^.]*\./i;
const RELAY_MAX_BYTES = 4 * 1024 * 1024;
// The one site that may use the paid proxy: it refuses datacenter addresses (this server's and Vercel's).
const MAY_PAY = /(^|\.)atsu\.moe$/i;
// "<way out> <host>", plus "/static" for pictures → until when not to try it again, after a refusal.
const refusedUntil = new Map();

/** Straight from this server: 5 seconds to start answering, 20 in all (a big page may take a while to arrive). */
async function direct(url, headers) {
  const c = new AbortController();
  const start = setTimeout(() => c.abort(), 5_000);
  setTimeout(() => c.abort(), 20_000).unref();
  try {
    return await fetch(url, { headers, signal: c.signal });
  } finally {
    clearTimeout(start);
  }
}

/** The site's answer straight from this server; for Atsumaru, through the paid proxy when it refuses this one. → [answer, whether it was paid for] */
async function cheapest(target, headers) {
  const init = (ms) => ({ headers, signal: AbortSignal.timeout(ms) });
  if (!MAY_PAY.test(target.hostname)) return [await fetch(target.href, init(20_000)), false];
  // Atsumaru's pages and lists share one address, but it may refuse only the lists: each is remembered on its own.
  const picture = target.pathname.startsWith("/static/");
  const spot = (way) => `${way} ${target.hostname}${picture ? "/static" : ""}`;
  const refuses = (way) => refusedUntil.get(spot(way)) > Date.now();
  const noted = (way, res, minutes) => {
    // A picture asked for too fast (429) is asked for again in a moment instead of being bought.
    if (res.status === 403 || (res.status === 429 && !picture)) refusedUntil.set(spot(way), Date.now() + (res.status === 403 ? minutes : 1) * 60_000);
    return res;
  };
  if (!refuses("direct")) {
    const res = noted("direct", await direct(target.href, headers), 10);
    // Only a refusal is paid for, never a slow or broken answer.
    if (!refuses("direct")) return [res, false];
    await res.body?.cancel();
  }
  const kind = picture ? "pictures" : "lists";
  if (refuses("proxy") || !canPay(kind)) return [new Response(null, { status: 403 }), false];
  const bought = await paidFetch(kind, target.href, init(25_000)).catch(() => new Response(null, { status: 502 }));
  return [noted("proxy", bought, 2), true];
}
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
const animeHeaven = makeAnimeHeaven({ direct: heavenFetch, viaProxy: vercelLane ? viaVercel : null });

// strm.cx's availability answers ("which versions does episode N have"), asked here for a whole show in one go over the
// warm pool above and kept 15 minutes, so the Worker makes one call instead of one subrequest per episode.
const strmTracks = new Map();
const strmAsking = new Map();
async function strmcxTracks(id, episode) {
  const key = `${id}:${episode}`;
  const hit = strmTracks.get(key);
  if (hit && hit.until > Date.now()) return hit.tracks;
  if (strmAsking.has(key)) return strmAsking.get(key);
  const job = (async () => {
    try {
      const res = await heavenFetch(`https://api.strm.cx/v1/availability?anilist_id=${id}&episode_number=${episode}`, {
        headers: { Accept: "application/json", "User-Agent": RELAY_UA },
        signal: AbortSignal.timeout(8_000),
      });
      if (!res.ok) return null;
      const data = await res.json();
      const tracks = data?.available ? (data.tracks ?? []).filter((t) => t === "ssub" || t === "hsub" || t === "dub") : [];
      strmTracks.set(key, { tracks, until: Date.now() + 15 * 60_000 });
      if (strmTracks.size > 5000) strmTracks.delete(strmTracks.keys().next().value);
      return tracks;
    } catch {
      return null;
    } finally {
      strmAsking.delete(key);
    }
  })();
  strmAsking.set(key, job);
  return job;
}

// Hard-sub servers' own APIs (AnimoTVSlash, Re:ANIME), called from here over the warm pool: one hop from the Worker
// instead of a cold connection to each site, and a good answer is kept 3 minutes (so is the episode list: 10).
const hsubKept = new Map();
const hsubAsking = new Map();
async function hsubCached(key, ttlMs, load, keep = (v) => !!v) {
  const hit = hsubKept.get(key);
  if (hit && hit.until > Date.now()) return hit.value;
  if (hsubAsking.has(key)) return hsubAsking.get(key);
  const job = (async () => {
    try {
      const value = await load();
      if (keep(value)) {
        hsubKept.set(key, { value, until: Date.now() + ttlMs });
        if (hsubKept.size > 2000) hsubKept.delete(hsubKept.keys().next().value);
      }
      return value;
    } finally {
      hsubAsking.delete(key);
    }
  })();
  hsubAsking.set(key, job);
  return job;
}

const ANIMO_API = "https://animotvslash.ru";
const ANIMO_HEADERS = { "User-Agent": RELAY_UA, Referer: `${ANIMO_API}/`, Origin: ANIMO_API };
const REANIME_API = "https://reanime.sharky.systems";

async function jsonFrom(url, headers, timeoutMs) {
  try {
    const res = await heavenFetch(url, { headers: { Accept: "application/json", ...headers }, signal: AbortSignal.timeout(timeoutMs) });
    return { status: res.status, data: res.ok ? await res.json().catch(() => null) : null };
  } catch {
    return { status: 0, data: null };
  }
}

/** AnimoTVSlash's sources for one episode: { status, data } (status 0 = it couldn't be reached). */
const animoSources = (id, episode, lang) =>
  hsubCached(
    `animo:${id}:${episode}:${lang}`,
    3 * 60_000,
    () => jsonFrom(`${ANIMO_API}/api/stream/sources/koto?anilistId=${id}&episode=${episode}&lang=${lang}`, ANIMO_HEADERS, 12_000),
    (r) => Array.isArray(r?.data?.sources) && r.data.sources.length > 0,
  );

const reanimeJson = (path, timeoutMs) => jsonFrom(`${REANIME_API}${path}`, {}, timeoutMs).then((r) => r.data);

/** Re:ANIME's resolve answer for one episode and server, retried once (it now and then fails or answers HD-1 for H-SUB). */
const reanimeResolve = (id, episode, audio, server) =>
  hsubCached(
    `reanime:${id}:${episode}:${audio}:${server}`,
    3 * 60_000,
    async () => {
      const path = `/api/resolve/ani/${id}/${episode}/${audio}?server=${encodeURIComponent(server)}`;
      const good = (d) => !!d?.ok && !!d.streamUrl && (server !== "H-SUB" || String(d.server ?? "").toUpperCase() === "H-SUB");
      const first = await reanimeJson(path, 7_000);
      if (good(first)) return first;
      await new Promise((r) => setTimeout(r, 400));
      const second = await reanimeJson(path, 7_000);
      return good(second) ? second : (second ?? first ?? { ok: false });
    },
    (d) => !!d?.ok && !!d.streamUrl,
  );

/** Re:ANIME's episode numbers (and which have a dub); for the hard-sub list, null unless the show has H-SUB releases. */
const reanimeEpisodes = (id, hsub) =>
  hsubCached(
    `reanime-eps:${id}:${hsub}`,
    10 * 60_000,
    async () => {
      const [sub, dub] = await Promise.all(["sub", "dub"].map((lang) => reanimeJson(`/api/episodes?anilistId=${id}&lang=${lang}`, 15_000)));
      const dubbed = new Set((dub?.ok ? dub.episodes ?? [] : []).map((e) => e.number));
      const episodes = (sub?.ok ? sub.episodes ?? [] : [])
        .filter((e) => Number.isInteger(e.number) && e.number > 0)
        .map((e) => ({ number: e.number, dub: dubbed.has(e.number), ...(e.title ? { title: e.title } : {}) }));
      if (!sub?.ok) return null;
      if (!hsub || !episodes.length) return episodes;
      // H-SUB comes and goes per episode, so probe the middle of the run to decide whether the show has any.
      const probe = await reanimeResolve(id, episodes[Math.floor(episodes.length / 2)].number, "sub", "H-SUB");
      return String(probe?.server ?? "").toUpperCase() === "H-SUB" ? episodes : [];
    },
    (v) => Array.isArray(v),
  );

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
      // AniList may refuse Vercel's addresses, or be out of its reach: another lane then.
      if (lane.name === "vercel" && (upstream.status === 403 || upstream.status >= 500) && attempt < MAX_ATTEMPTS) {
        await upstream.body?.cancel();
        lane.busyUntil = Date.now() + (upstream.status === 403 ? 10 : 1) * 60_000;
        continue;
      }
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
      // A lane that can't connect (Vercel or the proxy is down) sits out for a minute.
      if (lane.name !== "direct") lane.busyUntil = Date.now() + 60_000;
      if (attempt === MAX_ATTEMPTS) break;
      await sleep(lane.name === "direct" ? 400 * attempt : 0);
    }
  }
  if (failure) return { status: 502, body: { error: `AniList request failed: ${String(failure)}` } };
  return { status: 503, body: { error: "AniList is rate-limiting the proxy. Try again in a minute.", retryable: true } };
}

const coverCache = new Map();
const tmdbCache = new Map();

/** One of the Worker-blocked hosts, fetched from Render's IP instead. */
async function relay(url, referer, range) {
  let target;
  try {
    target = new URL(url);
  } catch {
    return { status: 400, body: { error: "Bad url" } };
  }
  const kickass = RELAY_KICKASS.test(target.hostname) && !RELAY_KICKASS_SEGMENTS.test(target.hostname);
  if (target.protocol !== "https:" || (!RELAY_HOSTS.includes(target.hostname) && !kickass && !RELAY_MANGAFIRE.test(target.hostname) && !(RELAY_BUDDY_COVER.test(target.hostname) && target.pathname.startsWith("/covers/"))))
    return { status: 400, body: { error: "Host not allowed" } };

  // Covers are small and asked for again and again: kept in memory for an hour.
  const cacheable = RELAY_BUDDY_COVER.test(target.hostname) && !range;
  if (cacheable) {
    const hit = coverCache.get(target.href);
    if (hit && hit.until > Date.now()) return { status: 200, body: hit.bytes, headers: hit.headers };
  }

  const headers = {
    "User-Agent": RELAY_UA,
    Accept: "*/*",
    ...(referer ? { Referer: referer, Origin: new URL(referer).origin } : {}),
    ...(range ? { Range: range } : {}),
    // Atsumaru's API puts a chapter's pages in a scrambled order unless the request carries browser fetch metadata.
    ...(target.hostname === "atsu.moe" ? { "Sec-Fetch-Site": "same-origin", "Sec-Fetch-Mode": "cors", "Sec-Fetch-Dest": "empty" } : {}),
  };
  let failure = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    let paidFor = false; // then it isn't asked for (and paid for) again
    try {
      const [upstream, wasPaid] = await cheapest(target, headers);
      paidFor = wasPaid;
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
      if (upstream.ok && cacheable && bytes.length) {
        if (coverCache.size >= 600) coverCache.delete(coverCache.keys().next().value);
        coverCache.set(target.href, { bytes, headers: out, until: Date.now() + 3600_000 });
      }
      if (upstream.ok || upstream.status === 206) return { status: upstream.status, body: bytes, headers: out };
      if ((upstream.status === 429 || upstream.status >= 500) && attempt < 3 && !paidFor) {
        await sleep(500 * attempt);
        continue;
      }
      return { status: upstream.status, body: bytes.length ? bytes : { error: `Upstream ${upstream.status}` } };
    } catch (e) {
      failure = e;
      if (attempt === 3 || paidFor) break;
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
      return send(res, 200, { ok: true, service: "anilist-proxy", upstreamProxy: !!paidFetch, paidMb: Math.round(paidToday() / 1e4) / 100, paid: { ...paid, limitMb: PAID_LIMIT / 1e6, saved: !!saved }, vercel: !!vercelLane, refused: [...refusedUntil].filter(([, until]) => until > Date.now()).map(([way]) => way) });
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

    // The hard-sub servers' own APIs (see hsubCached above).
    if (req.url === "/hsub") {
      let ask;
      try {
        ask = JSON.parse(body);
      } catch {
        return send(res, 400, { error: "Bad JSON" });
      }
      const id = Number(ask.id);
      const episode = Number(ask.episode);
      if (!Number.isInteger(id) || id < 1) return send(res, 400, { error: "Bad id" });
      if (ask.site === "animo" && Number.isInteger(episode) && episode > 0 && (ask.lang === "sub" || ask.lang === "dub")) {
        return send(res, 200, await animoSources(id, episode, ask.lang));
      }
      if (ask.site === "reanime" && ask.op === "resolve" && Number.isInteger(episode) && episode > 0 && (ask.audio === "sub" || ask.audio === "dub") && /^(?:HD-1|HD-2|H-SUB)$/.test(ask.server)) {
        return send(res, 200, { resolved: await reanimeResolve(id, episode, ask.audio, ask.server) });
      }
      if (ask.site === "reanime" && ask.op === "episodes") return send(res, 200, { episodes: await reanimeEpisodes(id, !!ask.hsub) });
      return send(res, 400, { error: "Unknown request" });
    }

    // A TMDB v3 request: { path: "/find/…?…", key } → TMDB's JSON (key: the Worker's TMDB_API_KEY, a v3 key or a v4 read token).
    // Kept 10 minutes, so the same show's lookups from different visitors cost one request.
    if (req.url === "/tmdb") {
      let ask;
      try {
        ask = JSON.parse(body);
      } catch {
        return send(res, 400, { error: "Bad JSON" });
      }
      const path = String(ask.path ?? "");
      const tkey = String(ask.key ?? process.env.TMDB_API_KEY ?? "");
      if (!/^\/[a-z0-9/_.,=&?%+:-]*$/i.test(path) || path.includes("..") || !tkey) return send(res, 400, { error: "Bad request" });
      const v4 = tkey.length > 40;
      const url = `https://api.themoviedb.org/3${path}${v4 ? "" : `${path.includes("?") ? "&" : "?"}api_key=${tkey}`}`;
      const ck = path;
      const hit = tmdbCache.get(ck);
      if (hit && hit.until > Date.now()) return send(res, 200, { tmdb: hit.body });
      const r = await heavenFetch(url, {
        headers: v4 ? { Authorization: `Bearer ${tkey}`, Accept: "application/json" } : { Accept: "application/json" },
        signal: AbortSignal.timeout(8_000),
      }).catch(() => null);
      if (!r) return send(res, 502, { error: "TMDB unreachable" });
      const json = await r.json().catch(() => null);
      if (!r.ok) return send(res, r.status === 404 ? 404 : 502, { error: `TMDB ${r.status}` });
      if (tmdbCache.size >= 800) tmdbCache.delete(tmdbCache.keys().next().value);
      tmdbCache.set(ck, { status: 200, body: json, until: Date.now() + 600_000 });
      return send(res, 200, { tmdb: json });
    }

    // strm.cx availability for a list of episodes of one show: { id, episodes: [1, 2, …] } → { tracks: { "1": ["hsub", …] } }
    // (an episode whose lookup failed is left out, so the caller can ask it again itself).
    if (req.url === "/strmcx") {
      let ask;
      try {
        ask = JSON.parse(body);
      } catch {
        return send(res, 400, { error: "Bad JSON" });
      }
      const id = Number(ask.id);
      const eps = Array.isArray(ask.episodes) ? [...new Set(ask.episodes.map(Number))].filter((n) => Number.isInteger(n) && n > 0 && n < 5000).slice(0, 150) : [];
      if (!Number.isInteger(id) || id < 1 || !eps.length) return send(res, 400, { error: "Bad request" });
      const tracks = {};
      let next = 0;
      await Promise.all(
        Array.from({ length: Math.min(16, eps.length) }, async () => {
          while (next < eps.length) {
            const n = eps[next++];
            const t = await strmcxTracks(id, n);
            if (t) tracks[n] = t;
          }
        }),
      );
      return send(res, 200, { tracks });
    }

    const out = await forward(body, req.headers.authorization);
    send(res, out.status, out.body, out.headers);
  } catch (e) {
    if (!res.headersSent) send(res, 500, { error: String(e) });
  }
}).listen(Number(process.env.PORT) || 10000, () => console.log("[anilist-proxy] listening"));
