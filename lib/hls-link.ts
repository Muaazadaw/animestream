// Links to this site's HLS route (app/api/hls), signed so the route needs no login: the strm.cx
// player loads video from its own iframe, which can't send the login cookie. A signature covers
// one address and Referer, so the route can't be used to fetch anything else.

const enc = new TextEncoder();
let key: Promise<CryptoKey> | null = null;

function hmacKey() {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET is not set");
  key ??= crypto.subtle.importKey("raw", enc.encode(`hls:${secret}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return key;
}

/** The signature for fetching `url` with `referer` (22 characters, base64url). */
/** Whether a signature from a link matches the expected one, compared without stopping at the first wrong character. */
export function sameSignature(given: string | null, expected: string): boolean {
  if (!given || given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

export async function hlsSignature(url: string, referer: string): Promise<string> {
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(), enc.encode(`${url}\n${referer}`)));
  let s = "";
  for (const b of mac.subarray(0, 16)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * A same-site link that plays `url` through the HLS route, sending `referer`. `best`: a master
 * playlist comes back listing only its highest quality (so a player can't start low); `direct`:
 * the playlists it lists are left at their own addresses rather than also going through here.
 */
export async function hlsLink(url: string, referer: string, opts: { best?: boolean; direct?: boolean } = {}): Promise<string> {
  const q = new URLSearchParams({ u: url, r: referer, s: await hlsSignature(url, referer) });
  if (opts.best) q.set("best", "1");
  if (opts.direct) q.set("direct", "1");
  return `/api/hls?${q}`;
}

/**
 * A same-site link to a subtitle file through the subtitle route (app/api/subs), which drops ASS
 * drawing commands that converted subtitles leave behind as text. Signed like HLS links, so the
 * strm.cx player's iframe can load it without the login. `referer` is sent along for sites that
 * only serve subtitle files to their own player.
 */
export async function subsLink(url: string, referer = ""): Promise<string> {
  // v: bumped whenever the cleanup changes, so browsers drop the copies they cached (a day) of the old output.
  const q = new URLSearchParams({ u: url, s: await hlsSignature(url, referer || "subs"), v: "3" });
  if (referer) q.set("r", referer);
  return `/api/subs?${q}`;
}
