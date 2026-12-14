// Fill the image cache (lib/pictures.ts) ahead of time, so the first visit after a deploy does
// not wait on AniList's slow image CDN: every home and manga-row cover is fetched once here and
// stored in Redis under the key and shape /api/cover reads.
//
//   node --env-file=.env.local scripts/warm-images.mjs [--limit N] [image-url ...]
//
// With image URLs given, it warms just those (handy after changing one row). It uses the
// CACHE_REDIS_* credentials in the env file; the deployed Worker's Redis is a Worker secret, so
// it may be a different database. Production keeps its own copy warm with the 5-minute cron
// (/api/cover/warm), which is why this script is a convenience for local or preview work rather
// than a required step before deploying. It only needs outbound HTTPS.

import { createHash } from "node:crypto";
import { Redis } from "@upstash/redis";

const redis = new Redis({ url: process.env.CACHE_REDIS_REST_URL, token: process.env.CACHE_REDIS_REST_TOKEN });
const KEEP = 30 * 86400;
const MAX = 4 << 20;

const args = process.argv.slice(2);
const limitAt = args.indexOf("--limit");
const LIMIT = limitAt >= 0 ? Number(args[limitAt + 1]) || Infinity : Infinity;

const TYPES = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", svg: "image/svg+xml" };

function season(date = new Date()) {
  const m = date.getMonth();
  return { season: m < 3 ? "WINTER" : m < 6 ? "SPRING" : m < 9 ? "SUMMER" : "FALL", year: date.getFullYear() };
}

function nextSeason() {
  const order = ["WINTER", "SPRING", "SUMMER", "FALL"];
  const now = season();
  const i = order.indexOf(now.season);
  return i === 3 ? { season: "WINTER", year: now.year + 1 } : { season: order[i + 1], year: now.year };
}

const ART = "id coverImage { extraLarge large } bannerImage";

async function anilist(query, variables = {}) {
  const res = await fetch("https://graphql.anilist.co", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`AniList ${res.status}`);
  return (await res.json()).data;
}

async function homeUrls() {
  const now = season();
  const next = nextSeason();
  const nowTs = Math.floor(Date.now() / 1000 / 900) * 900;
  const page = (n) => `latest${n}: Page(page: ${n}, perPage: 50) { airingSchedules(airingAt_greater: ${nowTs - 14 * 86400}, airingAt_lesser: ${nowTs}, sort: TIME_DESC) { media { ${ART} } } }`;
  const data = await anilist(
    `query ($season: MediaSeason, $year: Int, $nSeason: MediaSeason, $nYear: Int) {
      trending: Page(perPage: 20) { media(type: ANIME, sort: TRENDING_DESC, isAdult: false) { ${ART} } }
      season: Page(perPage: 20) { media(type: ANIME, season: $season, seasonYear: $year, sort: POPULARITY_DESC, isAdult: false) { ${ART} } }
      upcoming: Page(perPage: 20) { media(type: ANIME, season: $nSeason, seasonYear: $nYear, sort: POPULARITY_DESC, isAdult: false) { ${ART} } }
      top: Page(perPage: 20) { media(type: ANIME, sort: SCORE_DESC, isAdult: false) { ${ART} } }
      popular: Page(perPage: 20) { media(type: ANIME, sort: POPULARITY_DESC, isAdult: false) { ${ART} } }
      airing: Page(perPage: 10) { media(type: ANIME, status: RELEASING, sort: TRENDING_DESC, isAdult: false) { ${ART} } }
      soon: Page(perPage: 10) { media(type: ANIME, status: NOT_YET_RELEASED, sort: POPULARITY_DESC, isAdult: false) { ${ART} } }
      ${[1, 2, 3, 4, 5].map(page).join("\n")}
    }`,
    { season: now.season, year: now.year, nSeason: next.season, nYear: next.year },
  );
  return [
    ...data.trending.media,
    ...data.season.media,
    ...data.upcoming.media,
    ...data.top.media,
    ...data.popular.media,
    ...data.airing.media,
    ...data.soon.media,
    ...[1, 2, 3, 4, 5].flatMap((n) => data[`latest${n}`].airingSchedules.map((s) => s.media)),
  ];
}

async function mangaUrls() {
  const data = await anilist(`query {
    trending: Page(perPage: 20) { media(type: MANGA, sort: TRENDING_DESC, isAdult: false) { ${ART} } }
    releasing: Page(perPage: 20) { media(type: MANGA, status: RELEASING, sort: POPULARITY_DESC, isAdult: false) { ${ART} } }
    fresh: Page(perPage: 20) { media(type: MANGA, status: RELEASING, sort: START_DATE_DESC, isAdult: false) { ${ART} } }
    popular: Page(perPage: 20) { media(type: MANGA, sort: POPULARITY_DESC, isAdult: false) { ${ART} } }
    top: Page(perPage: 20) { media(type: MANGA, sort: SCORE_DESC, isAdult: false) { ${ART} } }
  }`);
  return [...data.trending.media, ...data.releasing.media, ...data.fresh.media, ...data.popular.media, ...data.top.media];
}

function urlsOf(cards) {
  const out = [];
  for (const m of cards) {
    for (const url of [m.coverImage?.extraLarge, m.coverImage?.large, m.bannerImage]) {
      if (typeof url === "string" && url.startsWith("https://s4.anilist.co/file/anilistcdn/")) out.push(url);
    }
  }
  return out;
}

const sha1 = (s) => createHash("sha1").update(s).digest("hex");

async function store(url) {
  const parsed = new URL(url);
  if (parsed.hostname !== "s4.anilist.co" || !parsed.pathname.startsWith("/file/anilistcdn/")) throw new Error("not AniList artwork");
  const key = `img:v1:${sha1(url)}`;
  if (await redis.exists(key)) return "cached";
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`image ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length > MAX) throw new Error("image too large");
  const ext = new URL(url).pathname.split(".").pop()?.toLowerCase() ?? "";
  const header = res.headers.get("content-type");
  const type = header?.startsWith("image/") ? header : (TYPES[ext] ?? "image/jpeg");
  const b64 = Buffer.from(bytes).toString("base64");
  await redis.set(key, { at: Date.now(), data: { type, b64 } }, { ex: KEEP });
  return "stored";
}

const given = args.filter((a) => a.startsWith("https://"));
const urls = (
  given.length ? [...new Set(given)] : [...new Set([...urlsOf(await homeUrls()), ...urlsOf(await mangaUrls())])]
).slice(0, LIMIT);
console.log(`${urls.length} artwork URLs`);

let stored = 0;
let cached = 0;
let failed = 0;
const queue = urls.slice();
async function worker() {
  for (;;) {
    const url = queue.shift();
    if (!url) return;
    try {
      const how = await store(url);
      if (how === "stored") stored++;
      else cached++;
    } catch (e) {
      failed++;
      if (failed <= 5) console.warn("skip", url, String(e).slice(0, 100));
    }
    if ((stored + cached + failed) % 25 === 0) console.log(`${stored + cached + failed}/${urls.length}`);
  }
}
await Promise.all(Array.from({ length: 16 }, worker));
console.log(`done: ${stored} new, ${cached} already cached, ${failed} failed`);
