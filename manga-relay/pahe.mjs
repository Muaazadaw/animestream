// AnimePahe through a real browser, on the owner's machine.
//
// animepahe.pw sits behind a Cloudflare *interactive* Turnstile challenge. Nothing that isn't a
// real, headed Chrome gets through it: plain fetch, curl_cffi, cloudscraper, headless Chrome and
// Playwright all stay on "Just a moment..." forever. puppeteer-real-browser drives an ordinary
// Chrome (patched at the CDP level, so the page's own challenge script runs) and its built-in
// turnstile handling clicks the checkbox, which does pass — in about 10 to 20 s, on the right
// exit IP.
//
// The owner's home connection can't even reach the site (the connection is reset), so every
// request travels through the residential proxy, in one sticky session: the clearance cookie is
// tied to that exit IP and to the browser's user agent.
//
// Once the portal tab is cleared, the API is asked from inside that tab (`fetch` same-origin), so
// there is no second fingerprint to satisfy:
//
//   GET /pahe/search?q=<text>                  → the site's /api?m=search JSON
//   GET /pahe/releases?id=<session>&page=<n>   → the site's /api?m=release JSON
//   GET /pahe/play?anime=<session>&ep=<session> → the resolution buttons of that episode
//   GET /pahe/stream?u=<kwik url>              → the HLS manifest the kwik player loads
//
// All of them need `x-manga-key`, and only animepahe / kwik / i.animepahe hosts are read.

import { connect } from "puppeteer-real-browser";

const SITE = (process.env.PAHE_SITE ?? "https://animepahe.pw").replace(/\/+$/, "");
const PROXY = (process.env.PAHE_PROXY ?? "").trim();
const STICKY = process.env.PAHE_STICKY !== "0";
const TURNSTILE = process.env.PAHE_TURNSTILE !== "0";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36";

// Chrome's own flags matter: a normal window (a pair of seconds at -32000 so it never steals
// focus) with background throttling off, so the challenge keeps running while the window is
// hidden behind whatever else is open.
const ARGS = [
  "--disable-notifications",
  "--mute-audio",
  "--window-size=1280,720",
  "--window-position=-32000,-32000",
  "--hide-scrollbars",
  "--disable-blink-features=AutomationControlled",
  "--disable-background-timer-throttling",
  "--disable-backgrounding-occluded-windows",
  "--disable-renderer-backgrounding",
];

const CHALLENGE = /just a moment|attention required|checking your browser|verify you are human|performing security verification/i;

let portal = null; // { browser, page, tag }
let opening = null;
const kwikCache = new Map(); // kwik url → { m3u8, at }
const KWIK_TTL = 30 * 60 * 1000;

/** The proxy, with a fresh sticky session id so the clearance cookie and the exit IP stay paired. */
function proxyOptions() {
  if (!PROXY) return undefined;
  let parsed;
  try {
    parsed = new URL(PROXY);
  } catch {
    console.warn(`[pahe] PAHE_PROXY is not a URL: ${PROXY.slice(0, 40)}`);
    return undefined;
  }
  const tag = `mayoi${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  let username = decodeURIComponent(parsed.username || "");
  if (STICKY && username && !/__sessid\./.test(username)) username += `__sessid.${tag}`;
  return {
    host: parsed.hostname,
    port: Number(parsed.port || (parsed.protocol === "https:" ? 443 : 80)),
    username: username || undefined,
    password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Wait for the challenge to clear (cf_clearance is set and the title is the site's). */
async function solved(page, budgetMs) {
  const until = Date.now() + budgetMs;
  while (Date.now() < until) {
    await sleep(1000);
    const title = await page.title().catch(() => "");
    const cookies = await page.cookies().catch(() => []);
    const cleared = cookies.some((c) => c.name === "cf_clearance");
    if (cleared && title && !CHALLENGE.test(title)) return true;
  }
  return false;
}

async function launch(tag) {
  const started = Date.now();
  const { browser, page } = await connect({
    headless: false,
    turnstile: TURNSTILE,
    args: ARGS,
    proxy: proxyOptions(),
  });
  console.log(`[pahe] browser up in ${Date.now() - started} ms (session ${tag})`);
  try {
    await page.goto(`${SITE}/`, { waitUntil: "domcontentloaded", timeout: 90_000 });
    if (!(await solved(page, 45_000))) throw new Error(`challenge not cleared (${(await page.title().catch(() => "?")) || "?"})`);
    const ua = await page.evaluate(() => navigator.userAgent).catch(() => "");
    console.log(`[pahe] cleared in ${Date.now() - started} ms, ua=${ua}`);
    return { browser, page, tag };
  } catch (e) {
    await browser.close().catch(() => {});
    throw e;
  }
}

/** The cleared tab, launched (or re-launched) as needed. */
async function getPortal() {
  if (portal) return portal;
  if (opening) return opening;
  opening = (async () => {
    let last;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        portal = await launch(`try${attempt}`);
        const mine = portal;
        mine.browser.once("disconnected", () => {
          if (portal === mine) portal = null;
        });
        return portal;
      } catch (e) {
        last = e;
        console.warn(`[pahe] attempt ${attempt} failed: ${String(e).slice(0, 160)}`);
        await sleep(2000);
      }
    }
    throw last ?? new Error("could not clear AnimePahe's challenge");
  })().finally(() => {
    opening = null;
  });
  return opening;
}

/** The portal, or a fresh one when the clearance has gone stale (a 403 from the site). */
async function portalAfter(status) {
  if (status !== 403 && status !== 503) return getPortal();
  console.warn(`[pahe] ${status}: dropping the browser and clearing the challenge again`);
  const old = portal;
  portal = null;
  if (old) old.browser.close().catch(() => {});
  return getPortal();
}

/** Ask the site's API from inside the cleared tab (same origin, same fingerprint). */
async function apiOnce(path) {
  const { page } = await getPortal();
  return page.evaluate(async (p) => {
    const r = await fetch(p, { headers: { Accept: "application/json" }, credentials: "include" });
    return { status: r.status, text: await r.text() };
  }, path);
}

export async function api(path) {
  let res = await apiOnce(path);
  if (res.status === 403 || res.status === 503) {
    await portalAfter(res.status);
    res = await apiOnce(path);
  }
  let data = null;
  try {
    data = JSON.parse(res.text);
  } catch {
    /* not JSON: the challenge page came back */
  }
  return { status: res.status, data, text: res.text.slice(0, 200) };
}

/** The resolution buttons of one episode's play page. */
export async function playPage(anime, episode) {
  const { page } = await getPortal();
  const path = `/play/${anime}/${episode}`;
  const res = await page.evaluate(async (p) => {
    const r = await fetch(p, { credentials: "include" });
    return { status: r.status, text: await r.text() };
  }, path);
  if (res.status !== 200) return { status: res.status, buttons: [] };
  const html = res.text;
  const buttons = [];
  const re = /<button[^>]*data-src="([^"]+)"[^>]*>/g;
  for (const m of html.matchAll(re)) {
    const attrs = m[0];
    const get = (name) => attrs.match(new RegExp(`data-${name}="([^"]*)"`))?.[1] ?? "";
    buttons.push({
      kwik: m[1].replace(/&amp;/g, "&"),
      fansub: get("fansub"),
      quality: get("resolution"),
      audio: get("audio"),
      av1: get("av1") === "1",
    });
  }
  const poster = html.match(/<meta property="og:image" content="([^"]+)"/)?.[1] ?? null;
  return { status: res.status, buttons, poster };
}

/** The HLS manifest a kwik page's own player loads. */
export async function kwikStream(kwikUrl) {
  const hit = kwikCache.get(kwikUrl);
  if (hit && Date.now() - hit.at < KWIK_TTL) return { status: 200, m3u8: hit.m3u8 };

  const { browser } = await getPortal();
  const page = await browser.newPage();
  const found = [];
  const listener = (req) => {
    const u = req.url();
    if (/\.m3u8(?:[?#]|$)/i.test(u)) found.push(u);
  };
  page.on("request", listener);
  try {
    // kwik's WAF blocks a bare navigation ("Sorry, you have been blocked"): its iframe is only ever
    // loaded from the player page, so it wants that Referer.
    await page.setUserAgent(UA).catch(() => {});
    await page.setExtraHTTPHeaders({ Referer: `${SITE}/`, "Accept-Language": "en-US,en;q=0.9" }).catch(() => {});
    await page.goto(kwikUrl, { waitUntil: "domcontentloaded", timeout: 45_000, referer: `${SITE}/` }).catch(() => {});
    for (let i = 0; i < 20 && !found.length; i++) {
      await sleep(500);
      if (i === 6) await page.evaluate(() => document.querySelector("video")?.play?.()?.catch?.(() => {})).catch(() => {});
    }
    let m3u8 = found[0] ?? null;
    if (!m3u8) {
      const src = await page.evaluate(() => {
        const v = document.querySelector("video");
        return v?.currentSrc || v?.src || [...document.querySelectorAll("source")].map((s) => s.src).find(Boolean) || "";
      }).catch(() => "");
      if (/\.m3u8/i.test(src)) m3u8 = src;
    }
    if (!m3u8) return { status: 404, m3u8: null };
    if (kwikCache.size > 500) kwikCache.clear();
    kwikCache.set(kwikUrl, { m3u8, at: Date.now() });
    return { status: 200, m3u8 };
  } finally {
    page.off("request", listener);
    page.close().catch(() => {});
  }
}

/** Start the browser now rather than on the first request (the challenge costs ~15 s). */
export function warm() {
  if (!PROXY) {
    console.warn("[pahe] PAHE_PROXY is not set: AnimePahe is off");
    return;
  }
  getPortal().catch((e) => console.warn(`[pahe] warm-up failed: ${String(e).slice(0, 160)}`));
}

export async function close() {
  const old = portal;
  portal = null;
  if (old) await old.browser.close().catch(() => {});
}

export const enabled = () => !!PROXY && !!SITE;
export const site = SITE;
