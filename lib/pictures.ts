// The pictures behind /api/cover: fetched once, then kept for a month in memory, Redis and (by
// the route) Cloudflare's edge cache, with the browser told to keep them for a year. Only
// AniList's CDN and TMDB are allowed, so this cannot be used as an open proxy.

import { toBase64 } from "./base64";
import { cached } from "./cache";
import { relayed } from "./relay";

export type Picture = { type: string; b64: string };

const TYPES: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  svg: "image/svg+xml",
};

/** A month: a cover URL names one fixed picture, and a re-upload gets a new address. */
const KEEP = 30 * 86400;
/** Larger than any cover; a bigger answer is refused rather than filling Redis. */
const MAX_BYTES = 4 << 20;

export function allowedPicture(url: URL): boolean {
  if (url.protocol !== "https:") return false;
  if (url.hostname === "s4.anilist.co") return url.pathname.startsWith("/file/anilistcdn/");
  if (url.hostname === "image.tmdb.org") return url.pathname.startsWith("/t/p/");
  // TheTVDB's banners and title logos, which the hero uses when TMDB has no art for a show.
  if (url.hostname === "artworks.thetvdb.com") return url.pathname.startsWith("/banners/");
  return false;
}

export async function pictureKey(url: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(url));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** What a picture really is, starting from what its site calls it (MangaBuddy UK calls its WebP pages JPEG), or null when it isn't one. */
export const realType = (bytes: Uint8Array, named: string): string | null =>
  [named, "image/webp", "image/jpeg", "image/png", "image/gif"].find((t) => looksLikePicture(bytes, t)) ?? null;

/** True for bytes that begin like the picture they claim to be (an error page must never be kept). */
export function looksLikePicture(bytes: Uint8Array, type: string): boolean {
  if (bytes.length < 12) return type === "image/svg+xml";
  if (type === "image/svg+xml") return true;
  if (type === "image/jpeg") return bytes[0] === 0xff && bytes[1] === 0xd8;
  if (type === "image/png") return bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  if (type === "image/gif") return bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46;
  if (type === "image/webp") {
    return (
      bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
    );
  }
  return true;
}

async function load(url: string): Promise<Picture> {
  const parsed = new URL(url);
  // AniList's image server answers 403 to Cloudflare Workers, so it goes through the relay
  // (TMDB and TheTVDB don't need it).
  const res =
    parsed.hostname === "s4.anilist.co"
      ? await relayed(url, "", 12_000)
      : await fetch(url, { headers: { Accept: "image/*" }, signal: AbortSignal.timeout(10_000) }).catch(() => null);
  if (!res?.ok || !res.body) throw new Error(`Picture ${res?.status ?? "unreachable"}`);

  const declared = Number(res.headers.get("content-length") ?? 0);
  if (declared > MAX_BYTES) throw new Error("Picture too large");
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length > MAX_BYTES) throw new Error("Picture too large");

  const ext = parsed.pathname.split(".").pop()?.toLowerCase() ?? "";
  const header = res.headers.get("content-type");
  const type = header?.startsWith("image/") ? header : (TYPES[ext] ?? "image/jpeg");
  if (!looksLikePicture(bytes, type)) throw new Error("Answer is not a picture");
  return { type, b64: toBase64(bytes) };
}

/** The picture at `url`, from the cache when it has been seen this month. */
export async function picture(url: string): Promise<Picture> {
  const key = await pictureKey(url);
  return cached<Picture>(
    `img:v1:${key}`,
    {
      fresh: KEEP,
      keep: KEEP,
      // A picture that big would be near Upstash's value limit: it is still sent (and Cloudflare's
      // edge keeps it), just not written to Redis.
      persist: (pic) => pic.b64.length < 900_000,
    },
    () => load(url),
  );
}

