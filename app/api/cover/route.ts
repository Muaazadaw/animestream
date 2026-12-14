import { NextResponse } from "next/server";
import { fromBase64, validPictureData } from "@/lib/base64";
import { background, dropCache } from "@/lib/cache";
import { allowedPicture, picture, pictureKey, type Picture } from "@/lib/pictures";

// GET /api/cover?u=<AniList or TMDB image URL> → the picture, from this site's cache.
// Every cover, banner and logo in the app points here (lib/images.ts), so a row never waits on
// AniList's slow image CDN and a picture that was seen once is served in milliseconds:
//
// - Cloudflare's edge cache, per location, without touching Redis;
// - Redis (a month), shared by every location and Worker;
// - the browser keeps it for a year, so repeat visits don't ask at all.
//
// Only AniList's artwork paths, TMDB's images and TheTVDB's banners are accepted, so this can't be
// pointed anywhere else.

const YEAR = "public, max-age=31536000, s-maxage=31536000, immutable";

/** Cloudflare's per-location cache, or null outside Workers (next dev). */
function edgeCache(): Cache | null {
  try {
    const caches = (globalThis as { caches?: { default?: Cache } }).caches;
    return caches?.default ?? null;
  } catch {
    return null;
  }
}

/**
 * The picture at `url`: the cached copy when it is intact, otherwise one fresh fetch (kept in its
 * place, so the next view is instant). `null` when the picture can't be had right now.
 */
async function cachedPicture(url: URL, key: string): Promise<Picture | null> {
  const intact = (pic: Picture | null): pic is Picture => !!pic && validPictureData(pic.b64);
  const first = await picture(url.href).catch(() => null);
  if (intact(first)) return first;
  // An unusable stored copy (padding left mid-string by the encoder that shipped on 14 December,
  // or a truncated write) can't be repaired in place, so fetch the picture again.
  await dropCache(`img:v1:${key}`);
  const second = await picture(url.href).catch(() => null);
  return intact(second) ? second : null;
}

export async function GET(req: Request) {
  let url: URL;
  try {
    url = new URL(new URL(req.url).searchParams.get("u") ?? "");
  } catch {
    return NextResponse.json({ error: "Bad address" }, { status: 400 });
  }
  if (!allowedPicture(url)) return NextResponse.json({ error: "Not an AniList or TMDB image" }, { status: 400 });

  const edge = edgeCache();
  const key = await pictureKey(url.href);
  const cacheKey = new Request(new URL(`/__picture/${key}`, req.url));

  const hit = await edge?.match(cacheKey).catch(() => undefined);
  if (hit) return hit;

  const pic = await cachedPicture(url, key);
  let bytes: ArrayBuffer | null = null;
  try {
    bytes = pic ? fromBase64(pic.b64) : null;
  } catch {
    // A stored copy that still can't be decoded: fall through to the redirect below.
  }
  if (!bytes || !pic) {
    // Nothing cached and the relay couldn't fetch it: hand the browser the original address so it
    // can load the picture from its own network, rather than leaving the card a flat colour. A
    // redirect isn't cached, so the next view tries this route (and its cache) again.
    return NextResponse.redirect(url.href, { status: 302, headers: { "Cache-Control": "no-store" } });
  }

  const res = new Response(bytes, {
    headers: {
      "Content-Type": pic.type,
      "Cache-Control": YEAR,
      // The picture never changes under one address.
      "X-Content-Type-Options": "nosniff",
    },
  });
  if (edge) background(edge.put(cacheKey, res.clone()).catch(() => null));
  return res;
}
