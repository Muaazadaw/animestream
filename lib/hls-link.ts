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
export async function hlsSignature(url: string, referer: string): Promise<string> {
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(), enc.encode(`${url}\n${referer}`)));
  let s = "";
  for (const b of mac.subarray(0, 16)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** A same-site link that plays `url` through the HLS route, sending `referer`. */
export async function hlsLink(url: string, referer: string): Promise<string> {
  const q = new URLSearchParams({ u: url, r: referer, s: await hlsSignature(url, referer) });
  return `/api/hls?${q}`;
}
