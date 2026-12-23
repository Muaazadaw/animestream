// The Worker's entry point: OpenNext's Next.js handler, plus a scheduled task and two
// raw-socket routes for AnimeHeaven (see below).
//
// AniList requests go through the proxy in anilist-proxy/ (on Render, whose free plan puts a
// service to sleep after 15 idle minutes and takes most of a minute to wake). The cron trigger
// in wrangler.jsonc calls its health check every 10 minutes so it never falls asleep.
//
// AnimeHeaven (animeheaven.me, and the video hosts such as ci.animeheaven.me) answers 400 to
// any request that carries a `Cf-Worker` header (which Cloudflare adds to every request a
// Worker's `fetch` makes) and to any request marked `Sec-Fetch-Site: cross-site` (which every
// browser adds to a <video> on another site). Over a raw TLS socket (`cloudflare:sockets`) we
// write the HTTP request ourselves, so neither header is there, and the full episode file comes
// back. Its video files stream straight through this Worker:
//
//   /api/tls?u=<url>&s=<sig>        a video file, Range passed through (see streamVideo)
//   /api/aheaven?u=<url>&s=<sig>    a page's HTML (`c=<cookie>` for gate.php, `probe=1` for size)
//
// Both are signed by lib/sources/animeheaven.ts (HMAC of the address with AUTH_SECRET), so
// they only ever fetch AnimeHeaven addresses, and the strm.cx player's iframe can load them
// without the login.

// @ts-ignore: built by `opennextjs-cloudflare build`
import { default as handler } from "./.open-next/worker.js";
// @ts-ignore: provided by the Workers runtime (no local type declarations for it)
import { connect } from "cloudflare:sockets";
import { SESSION_COOKIE, signValue } from "./lib/signed";

/** The wrangler.jsonc cron that rebuilds the manga feed. */
const MANGA_CRON = "*/15 * * * *";
/** The wrangler.jsonc cron that warms the home rows' artwork (and the manga feed's on the way). */
const PICTURE_CRON = "*/5 * * * *";
/** The wrangler.jsonc cron that wakes the AniList proxy; also rebuilds the hero slides. */
const HOME_CRON = "*/10 * * * *";
/** The wrangler.jsonc cron that sends phone notifications (after the manga feed above is rebuilt). */
const PUSH_CRON = "7,22,37,52 * * * *";

type Ctx = { waitUntil(p: Promise<unknown>): void };

type Env = {
  AUTH_SECRET?: string;
  ANILIST_PROXY_URL?: string;
};

/** Video and page hosts the signed links may reach: animeheaven.me and its subdomains. */
const ALLOWED = /(^|\.)animeheaven\.me$/i;
const SITE = "https://animeheaven.me";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const enc = new TextEncoder();

function b64url(bytes: Uint8Array) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const keys = new Map<string, Promise<CryptoKey>>();

/** The signature lib/sources/animeheaven.ts puts in a link. */
async function expectedSignature(secret: string, url: string) {
  let key = keys.get(secret);
  if (!key) {
    key = crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    keys.set(secret, key);
  }
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", await key, enc.encode(`ah:${url}`)));
  return b64url(mac.subarray(0, 16));
}

/** Length-independent comparison of the two signatures. */
function same(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** The address a signed link points at, or null if the link is unsigned or not AnimeHeaven's. */
async function targetOf(request: URL, env: Env): Promise<URL | null> {
  const raw = request.searchParams.get("u");
  const sig = request.searchParams.get("s");
  if (!raw || !sig || !env.AUTH_SECRET) return null;
  let target: URL;
  try {
    target = new URL(raw);
  } catch {
    return null;
  }
  if (target.protocol !== "https:" || !ALLOWED.test(target.hostname)) return null;
  if (!same(sig, await expectedSignature(env.AUTH_SECRET, raw))) return null;
  return target;
}

type Raw = {
  status: number;
  headers: Record<string, string>;
  body: ReadableStream<Uint8Array>;
  close(): void;
};

/** Where the response headers end (`\r\n\r\n`), or -1. */
function headerEnd(buf: Uint8Array) {
  for (let i = 3; i < buf.length; i++) {
    if (buf[i] === 10 && buf[i - 1] === 13 && buf[i - 2] === 10 && buf[i - 3] === 13) return i - 3;
  }
  return -1;
}

/** GET `url` over TLS, writing the request by hand so no Worker headers are added. */
async function rawGet(url: URL, headers: Record<string, string>): Promise<Raw> {
  const socket = connect({ hostname: url.hostname, port: 443 }, { secureTransport: "on" });
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    try {
      socket.close();
    } catch {
      // already closed by the far end
    }
  };

  const writer = socket.writable.getWriter();
  let head = `GET ${url.pathname}${url.search} HTTP/1.1\r\nHost: ${url.host}\r\n`;
  for (const [name, value] of Object.entries(headers)) head += `${name}: ${value}\r\n`;
  head += "Connection: close\r\n\r\n";
  await writer.write(enc.encode(head));
  writer.releaseLock();

  const reader = socket.readable.getReader();
  let buf = new Uint8Array(0);
  let end = -1;
  while (end < 0) {
    const { done, value } = await reader.read();
    if (done) break;
    const next = new Uint8Array(buf.length + value.length);
    next.set(buf);
    next.set(value, buf.length);
    buf = next;
    end = headerEnd(buf);
    if (end < 0 && buf.length > 64_000) break;
  }
  if (end < 0) {
    try {
      await reader.cancel();
    } catch {
      // nothing to cancel
    }
    close();
    throw new Error("AnimeHeaven did not answer");
  }

  const lines = new TextDecoder().decode(buf.subarray(0, end)).split("\r\n");
  const status = Number((lines[0] ?? "").split(" ")[1]) || 0;
  const out: Record<string, string> = {};
  for (const line of lines.slice(1)) {
    const colon = line.indexOf(":");
    if (colon > 0) out[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim();
  }

  let rest = buf.subarray(end + 4);
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      if (rest.length) controller.enqueue(rest);
      rest = new Uint8Array(0);
    },
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          controller.close();
          close();
        } else {
          controller.enqueue(value);
        }
      } catch (err) {
        controller.error(err);
        close();
      }
    },
    cancel() {
      reader.cancel().catch(() => null);
      close();
    },
  });

  return { status, headers: out, body, close };
}

/** A raw response's whole body as text (or as much of it as `cap` allows). */
async function textOf(raw: Raw, cap: number) {
  const reader = raw.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  while (total < cap) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    total += value.length;
  }
  try {
    await reader.cancel();
  } catch {
    // already ended
  }
  raw.close();
  const all = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return new TextDecoder().decode(all);
}

/** A page's HTML (or, with `probe`, its size), fetched with the Referer AnimeHeaven expects. */
async function pageOf(target: URL, cookie: string | null, probe: boolean) {
  const headers: Record<string, string> = {
    "User-Agent": UA,
    Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    Referer: `${SITE}/`,
  };
  if (cookie) headers.Cookie = cookie;
  if (probe) headers.Range = "bytes=0-0";
  const raw = await rawGet(target, headers);
  if (probe) {
    raw.close();
    const total =
      Number((raw.headers["content-range"] ?? "").split("/")[1]) || Number(raw.headers["content-length"]) || 0;
    return new Response(JSON.stringify({ status: raw.status, length: total }), {
      status: 200,
      headers: { "content-type": "application/json", "cache-control": "no-store" },
    });
  }
  const text = await textOf(raw, 8 << 20);
  return new Response(text, {
    status: raw.status === 200 ? 200 : 502,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
}

/** The episode file, streamed as it arrives; Range goes straight through to the host. */
async function videoOf(request: Request, target: URL) {
  const headers: Record<string, string> = {
    "User-Agent": UA,
    Accept: "*/*",
    Referer: `${SITE}/`,
  };
  const range = request.headers.get("range");
  if (range) headers.Range = range;
  const ifRange = request.headers.get("if-range");
  if (ifRange) headers["If-Range"] = ifRange;
  const raw = await rawGet(target, headers);

  const out = new Headers({
    "content-type": raw.headers["content-type"] ?? "video/mp4",
    // The strm.cx player's iframe is another origin; the link is signed, so any origin may read it.
    "access-control-allow-origin": "*",
    "access-control-expose-headers": "content-length, content-range, accept-ranges",
    "cache-control": raw.headers["cache-control"] ?? "public, max-age=3600",
  });
  for (const name of [
    "content-length",
    "content-range",
    "accept-ranges",
    "last-modified",
    "etag",
    "content-disposition",
  ]) {
    const value = raw.headers[name];
    if (value) out.set(name, value);
  }
  if (request.method === "HEAD") {
    raw.close();
    return new Response(null, { status: raw.status, headers: out });
  }
  return new Response(raw.body, { status: raw.status, headers: out });
}

export default {
  async fetch(request: Request, env: Env, ctx: Ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/api/tls" || url.pathname === "/api/aheaven") {
      if (request.method === "OPTIONS") {
        return new Response(null, {
          status: 204,
          headers: {
            "access-control-allow-origin": "*",
            "access-control-allow-methods": "GET, HEAD, OPTIONS",
            "access-control-allow-headers": "Range, If-Range",
            "access-control-expose-headers": "content-length, content-range, accept-ranges",
          },
        });
      }
      const target = await targetOf(url, env).catch(() => null);
      if (!target) return new Response("Not found", { status: 404 });
      try {
        return url.pathname === "/api/tls"
          ? await videoOf(request, target)
          : await pageOf(target, url.searchParams.get("c"), url.searchParams.get("probe") === "1");
      } catch (err) {
        return new Response(`AnimeHeaven: ${err instanceof Error ? err.message : String(err)}`, { status: 502 });
      }
    }
    return handler.fetch(request, env, ctx);
  },
  async scheduled(event: { cron?: string }, env: Env, ctx: Ctx) {
    // Every 15 minutes: rebuild the manga home's Latest Updates, so a new chapter on any source
    // shows up without a visitor having to trigger it (see app/api/manga/refresh).
    if (event.cron === MANGA_CRON) {
      if (env.AUTH_SECRET) {
        const req = new Request("https://mayoi.co/api/manga/refresh", { method: "POST", headers: { "x-cron-key": env.AUTH_SECRET } });
        ctx.waitUntil(Promise.resolve(handler.fetch(req, env, ctx)).catch(() => null));
      }
      return;
    }
    // Every 5 minutes: fetch another slice of the home rows' artwork into the cache, so visitors
    // find covers in Redis (milliseconds) instead of waiting on AniList's image CDN (seconds).
    if (event.cron === PICTURE_CRON) {
      if (env.AUTH_SECRET) {
        const req = new Request("https://mayoi.co/api/cover/warm", { method: "POST", headers: { "x-cron-key": env.AUTH_SECRET } });
        // Logged so `wrangler tail` shows whether the warm-up ran, what it answered, and how many
        // pictures it fetched — otherwise a broken secret would look like a quiet success.
        ctx.waitUntil(
          Promise.resolve(handler.fetch(req, env, ctx))
            .then((res) => console.log(`[cron] cover warm answered ${res.status}`))
            .catch((err) => console.error(`[cron] cover warm failed: ${err instanceof Error ? err.message : String(err)}`)),
        );
      }
      return;
    }
    if (event.cron === PUSH_CRON) {
      if (env.AUTH_SECRET) {
        const req = new Request("https://mayoi.co/api/push/send", { method: "POST", headers: { "x-cron-key": env.AUTH_SECRET } });
        ctx.waitUntil(
          Promise.resolve(handler.fetch(req, env, ctx))
            .then(async (res) => console.log(`[cron] push answered ${res.status} ${(await res.text().catch(() => "")).slice(0, 160)}`))
            .catch((err) => console.error(`[cron] push failed: ${err instanceof Error ? err.message : String(err)}`)),
        );
      }
      return;
    }
    const url = (env.ANILIST_PROXY_URL ?? "").trim();
    if (url) ctx.waitUntil(fetch(url, { signal: AbortSignal.timeout(60_000) }).catch(() => null));
    // Every 10 minutes: rebuild the home page's hero slides (TMDB's backdrop and title logo), on
    // their own rather than inside the manga refresh, so a slow feed can't leave the header with no
    // logo for hours. Logged for `wrangler tail`, like the artwork warm-up above.
    if (event.cron === HOME_CRON && env.AUTH_SECRET) {
      const secret = env.AUTH_SECRET;
      ctx.waitUntil(
        (async () => {
          const warm = new Request("https://mayoi.co/api/home/warm", { method: "POST", headers: { "x-cron-key": secret } });
          const res = await handler.fetch(warm, env, ctx);
          console.log(`[cron] home warm answered ${res.status} ${(await res.text().catch(() => "")).slice(0, 120)}`);
          // Then open the home page itself, signed in as the site. A timed page is only rebuilt when someone asks
          // for it, so without this the first visitor after a quiet spell was shown a copy hours old (new
          // episodes missing) and only that visit started the rebuild.
          const cookie = `${SESSION_COOKIE}=${await signValue(secret, "cron", 300)}`;
          const page = await handler.fetch(new Request("https://mayoi.co/", { headers: { cookie } }), env, ctx);
          console.log(`[cron] home page answered ${page.status}`);
        })().catch((err) => console.error(`[cron] home refresh failed: ${err instanceof Error ? err.message : String(err)}`)),
      );
    }
  },
};

// Durable Objects OpenNext's caching uses must be exported from the entry point.
// @ts-ignore: built by `opennextjs-cloudflare build`
export { DOQueueHandler, DOShardedTagCache, BucketCachePurge } from "./.open-next/worker.js";
