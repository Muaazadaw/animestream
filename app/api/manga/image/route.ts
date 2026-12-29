import { NextResponse } from "next/server";
import { fromBase64, toBase64, validPictureData } from "@/lib/base64";
import { dropCache, keepPage, keptPage, peekCache, refreshCache } from "@/lib/cache";
import { pictureKey, realType } from "@/lib/pictures";
import { relayConfigured, relayed } from "@/lib/relay";
import { isImageUrl as isAtsumaruImage, REFERER as ATSUMARU_REFERER } from "@/lib/manga/atsumaru";
import { isMangaCover } from "@/lib/manga/cover-url";
import { isCoverUrl as isMangaBuddyCover, REFERER as MANGABUDDY_REFERER } from "@/lib/manga/mangabuddy";
import { isImageUrl as isMangaKatanaImage, isCoverUrl as isMangaKatanaCover } from "@/lib/manga/mangakatana";
import { isImageUrl as isMangaFireImage, REFERER as MANGAFIRE_REFERER } from "@/lib/manga/mangafire";
import { isImageUrl as isMangaPillImage, REFERER as MANGAPILL_REFERER } from "@/lib/manga/mangapill";

// GET /api/manga/image?u=<MangaKatana, MangaPill, MangaBuddy, WeebCentral, Asura, MangaFire or Atsumaru image URL> → the image.
// MangaKatana's image server answers one connection slowly and browsers open at most
// six to it, so a chapter crawls in. Through here the browser can ask for every page
// at once (HTTP/2), the server fetches them side by side, and a cover is kept in Redis
// for the next reader — the same cache path /api/cover uses for AniList artwork.
// Chapter pages are passed through as-is and skip Redis: each is read about once, and
// keeping them for 30 days filled the picture databases. Atsumaru's are kept a week in R2: they
// may come through the paid proxy (anilist-proxy/), so each should be fetched only once. MangaPill's, MangaBuddy's,
// MangaFire's and Atsumaru's image servers refuse any Referer but their own, which only
// a server can send. Only those sites' image URLs are accepted.

const TYPES: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif" };
/** Above this, keep the original bytes flowing instead of turning them into base64. */
const CACHE_BYTES = 1_500_000;
const SMALL_COVER = 150_000;
const KEEP = 30 * 86400;
const CACHE = "public, max-age=86400, s-maxage=2592000, immutable";

type Stored = { type: string; b64: string };
type Fetched = { response: Response; type: string; bytes?: Uint8Array };

function refererFor(url: string): string | null {
  if (isMangaKatanaImage(url) || isMangaKatanaCover(url)) return "https://mangakatana.com/";
  if (isMangaPillImage(url)) return MANGAPILL_REFERER;
  if (isMangaBuddyCover(url)) return MANGABUDDY_REFERER;
  if (isAtsumaruImage(url)) return ATSUMARU_REFERER;
  if (isMangaFireImage(url)) return MANGAFIRE_REFERER;
  // Covers of MangaBuddy UK and WeebCentral, for the browser-side fallback (components/ImageRescue), and the pages of
  // both and of Asura, which only this route can read for a download (lib/downloads.ts). None of them is ever relayed.
  try {
    const u = new URL(url);
    if (u.protocol === "https:" && /\.(?:webp|jpe?g|png)$/i.test(u.pathname)) {
      if (/(^|\.)sags2mobile\.com$/i.test(u.hostname)) return "https://mangabuddy1.co.uk/";
      if (/(^|\.)(?:compsci88\.com|lastation\.us|planeptune\.us|lowee\.us|leanbox\.us)$/i.test(u.hostname)) return "https://weebcentral.com/";
      if (/(^|\.)asurascans\.com$/i.test(u.hostname)) return "https://asurascans.com/";
    }
  } catch {}
  return null;
}

/** Fetch one picture from its source; null when the source can't be reached. */
async function fetchImage(url: string, referer: string): Promise<Fetched | null> {
  // MangaBuddy's covers go through the relay first (it keeps them in memory); a try straight from the edge after.
  let res: Response | null = null;
  if (isMangaBuddyCover(url) && relayConfigured()) {
    const r = await relayed(url, MANGABUDDY_REFERER, 3_000);
    if (r.ok) res = r;
  }
  if (!res) res = await fetchChecked(url, referer);
  // Atsumaru turns Cloudflare away, and MangaFire's page CDN turns every datacenter away: both
  // come through the relay in anilist-proxy/, whose requests leave through the residential proxy.
  const renderReferer = isMangaFireImage(url) ? MANGAFIRE_REFERER : isAtsumaruImage(url) ? ATSUMARU_REFERER : isMangaBuddyCover(url) ? MANGABUDDY_REFERER : null;
  if (!res?.ok && renderReferer && relayConfigured()) {
    res = await relayed(url, renderReferer, 20_000);
    if (!res.ok) console.error("[manga/image] relay failed", { host: new URL(url).host, status: res.status });
  }
  if (!res?.ok || !res.body) return null;

  // MangaKatana labels everything application/octet-stream; go by the extension instead.
  const ext = new URL(url).pathname.split(".").pop()?.toLowerCase() ?? "";
  const header = res.headers.get("content-type");
  const type = header?.startsWith("image/") ? header : (TYPES[ext] ?? "image/jpeg");
  // A page that declares itself too big for the cache is delivered untouched, byte for byte.
  if (!isAtsumaruImage(url) && Number(res.headers.get("content-length") ?? 0) > CACHE_BYTES) return { response: res, type };
  const bytes = new Uint8Array(await res.arrayBuffer());
  const real = bytes.length ? realType(bytes, type) : null;
  return real ? { response: res, type: real, bytes } : null;
}

/** A cached small picture, decoded for the browser. */
function cachedResponse(pic: Stored): Response {
  return new Response(fromBase64(pic.b64), {
    headers: { "Content-Type": pic.type, "Cache-Control": CACHE, "X-Content-Type-Options": "nosniff" },
  });
}

export async function GET(req: Request) {
  const url = new URL(req.url).searchParams.get("u") ?? "";
  const referer = refererFor(url);
  if (!referer) return NextResponse.json({ error: "Not a manga page image" }, { status: 400 });

  const cover = isMangaCover(url);
  const key = `mimg:v1:${await pictureKey(url)}`;
  const hit = cover ? await peekCache<Stored>(key, KEEP) : null;
  if (hit && validPictureData(hit.b64)) return cachedResponse(hit);
  if (hit) await dropCache(key);

  const paid = isAtsumaruImage(url);
  const kept = paid ? await keptPage(await pictureKey(url)) : null;
  if (kept) return new Response(kept.body, { headers: { "Content-Type": kept.type, "Cache-Control": CACHE, "X-Content-Type-Options": "nosniff" } });

  const got = await fetchImage(url, referer);
  if (!got) return NextResponse.json({ error: "Couldn't load this image" }, { status: 502 });
  const headers = { "Content-Type": got.type, "Cache-Control": CACHE, "X-Content-Type-Options": "nosniff" };
  // Chapter pages, big pictures and pictures without a Content-Length stay direct; only covers take
  // the Redis path. Neither path changes a pixel.
  if (!got.bytes) return new Response(got.response.body, { headers });
  if (paid && (!cover || got.bytes.length > SMALL_COVER)) keepPage(await pictureKey(url), got.bytes, got.type);
  if (!cover || got.bytes.length > CACHE_BYTES) return new Response(got.bytes.buffer as ArrayBuffer, { headers });

  const pic = await refreshCache<Stored>(
    key,
    {
      fresh: KEEP,
      keep: KEEP,
      // A rare cover over ~150 KB stays in memory only (Atsumaru's are kept like its pages, above).
      persist: (p) => p.b64.length < (SMALL_COVER * 4) / 3,
    },
    async () => ({ type: got.type, b64: toBase64(got.bytes!) }),
  );
  if (!validPictureData(pic.b64)) return NextResponse.json({ error: "Bad cached image" }, { status: 502 });
  return cachedResponse(pic);
}

/** A fetch that follows redirects only to other manga image hosts this route accepts (never to an address of an attacker's choosing). */
async function fetchChecked(first: string, referer: string): Promise<Response | null> {
  let url = first;
  for (let hops = 0; hops < 3; hops++) {
    const res = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
        Referer: referer,
      },
      cache: "no-store",
      redirect: "manual",
    }).catch(() => null);
    const next = res && res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
    if (!res || !next) return res;
    try {
      url = new URL(next, url).href;
    } catch {
      return null;
    }
    if (!refererFor(url)) return null;
  }
  return null;
}
