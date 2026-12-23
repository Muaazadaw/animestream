// Phone notifications (Web Push): which devices asked for them, and sending one. Server only.
//
// A device that turns them on gives us an address at its browser maker's push service (Google, Apple, Mozilla or
// Microsoft) and two keys. We encrypt the message for that device (RFC 8291) and sign the request with the site's
// own key pair (VAPID, RFC 8292), which is made on first use and kept with the accounts.

import { dbGet, dbSet, withLock } from "./db";

/** What public/sw.js shows. The pictures and buttons are for Android and computers: iPhones only show the text. */
export type PushMessage = {
  title: string;
  body: string;
  url: string;
  tag: string;
  /** The cover. */
  icon?: string | null;
  /** Wide artwork, and the title's see-through logo to put on it. */
  image?: string | null;
  logo?: string | null;
  buttons?: { title: string; url: string }[];
};
export type Subscription = { endpoint: string; p256dh: string; auth: string };
type Device = { user: string; p256dh: string; auth: string; at: number };
export type SiteKeys = { publicKey: string; privateKey: JsonWebKey };

/** Every device with notifications on, by its push address, so one device belongs to one account. */
const DEVICES = "push:devices";
const SITE_KEYS = "push:vapid";
const DEVICES_PER_USER = 10;

/** The browsers' own push services: we send requests to these addresses, so nothing else may be registered. */
const PUSH_HOST = /^(fcm\.googleapis\.com|jmt17\.google\.com|([a-z0-9-]+\.)+(push\.apple\.com|notify\.windows\.com|push\.services\.mozilla\.com))$/;

const utf8 = (s: string) => new TextEncoder().encode(s);
const b64url = (b: ArrayBuffer | Uint8Array) => Buffer.from(b as Uint8Array).toString("base64url");
const bytes = (s: string) => new Uint8Array(Buffer.from(s, "base64url"));

function joined(...parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** A browser's subscription, or null when it isn't one we can send to. */
export function readSubscription(raw: unknown): Subscription | null {
  const { endpoint, keys } = (raw ?? {}) as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  if (typeof endpoint !== "string" || endpoint.length > 1000 || typeof keys?.p256dh !== "string" || typeof keys.auth !== "string") return null;
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.port || url.username || !PUSH_HOST.test(url.hostname)) return null;
  const point = bytes(keys.p256dh);
  if (point.length !== 65 || point[0] !== 4 || bytes(keys.auth).length !== 16) return null;
  return { endpoint, p256dh: keys.p256dh, auth: keys.auth };
}

export async function allDevices(): Promise<Record<string, Device>> {
  return (await dbGet<Record<string, Device>>(DEVICES)) ?? {};
}

/** Changes the device list with nobody else changing it; `change` returns false when there is nothing to save. */
function editDevices(change: (all: Record<string, Device>) => boolean) {
  return withLock(DEVICES, async () => {
    const all = await allDevices();
    if (change(all)) await dbSet(DEVICES, all);
  });
}

export function saveDevice(user: string, { endpoint, p256dh, auth }: Subscription) {
  return editDevices((all) => {
    const had = all[endpoint];
    if (had?.user === user && had.p256dh === p256dh && had.auth === auth) return false;
    all[endpoint] = { user, p256dh, auth, at: Date.now() };
    const mine = Object.keys(all).filter((e) => all[e].user === user).sort((a, b) => all[b].at - all[a].at);
    for (const old of mine.slice(DEVICES_PER_USER)) delete all[old];
    return true;
  });
}

/** Stops sending to these addresses (only `user`'s own, when given). */
export function forgetDevices(endpoints: string[], user?: string) {
  return editDevices((all) => {
    const drop = endpoints.filter((e) => all[e] && (!user || all[e].user === user));
    for (const e of drop) delete all[e];
    return drop.length > 0;
  });
}

/** Stops sending to every device of an account (deleted, or signed out everywhere). */
export function forgetUser(user: string) {
  return editDevices((all) => {
    const drop = Object.keys(all).filter((e) => all[e].user === user);
    for (const e of drop) delete all[e];
    return drop.length > 0;
  });
}

export async function newSiteKeys(): Promise<SiteKeys> {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  return { publicKey: b64url(await crypto.subtle.exportKey("raw", pair.publicKey)), privateKey: await crypto.subtle.exportKey("jwk", pair.privateKey) };
}

/** The site's key pair. Every device is tied to it, so it is made once and never replaced. */
export async function siteKeys(): Promise<SiteKeys> {
  const have = await dbGet<SiteKeys>(SITE_KEYS);
  if (have) return have;
  return withLock(SITE_KEYS, async () => {
    const made = (await dbGet<SiteKeys>(SITE_KEYS)) ?? (await newSiteKeys());
    await dbSet(SITE_KEYS, made);
    return made;
  });
}

/** The Authorization header that proves a push comes from this site. */
export async function authorization(endpoint: string, keys: SiteKeys): Promise<string> {
  const claims = { aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: "https://mayoi.co" };
  const unsigned = [{ typ: "JWT", alg: "ES256" }, claims].map((part) => b64url(utf8(JSON.stringify(part)))).join(".");
  const key = await crypto.subtle.importKey("jwk", keys.privateKey, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, utf8(unsigned));
  return `vapid t=${unsigned}.${b64url(signature)}, k=${keys.publicKey}`;
}

async function hkdf(salt: Uint8Array<ArrayBuffer>, secret: ArrayBuffer | Uint8Array<ArrayBuffer>, info: Uint8Array<ArrayBuffer>, length: number) {
  const key = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, length * 8));
}

/** `text` encrypted so only this device can read it (RFC 8291). `fixed` is for the test, which checks the RFC's own example. */
export async function encryptFor(
  device: Pick<Subscription, "p256dh" | "auth">,
  text: string,
  fixed?: { salt: Uint8Array<ArrayBuffer>; pair: CryptoKeyPair },
): Promise<Uint8Array<ArrayBuffer>> {
  const curve = { name: "ECDH", namedCurve: "P-256" };
  const pair = fixed?.pair ?? (await crypto.subtle.generateKey(curve, true, ["deriveBits"]));
  const salt = fixed?.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const ours = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const theirs = bytes(device.p256dh);
  const shared = await crypto.subtle.deriveBits(
    { name: "ECDH", public: await crypto.subtle.importKey("raw", theirs, curve, false, []) },
    pair.privateKey,
    256,
  );
  const secret = await hkdf(bytes(device.auth), shared, joined(utf8("WebPush: info\0"), theirs, ours), 32);
  const key = await crypto.subtle.importKey("raw", await hkdf(salt, secret, utf8("Content-Encoding: aes128gcm\0"), 16), "AES-GCM", false, ["encrypt"]);
  const iv = await hkdf(salt, secret, utf8("Content-Encoding: nonce\0"), 12);
  // A 2 marks the end of the last (only) record.
  const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, joined(utf8(text), new Uint8Array([2])));
  // Header: salt, record size (4096), then our public key with its length.
  return joined(salt, new Uint8Array([0, 0, 16, 0, ours.length]), ours, new Uint8Array(sealed));
}

/** Sends one notification. Returns the push service's status (201 is delivered to it), 0 when it couldn't be reached. */
export async function sendPush(to: Subscription, message: PushMessage, keys: SiteKeys): Promise<number> {
  try {
    const res = await fetch(to.endpoint, {
      method: "POST",
      headers: {
        Authorization: await authorization(to.endpoint, keys),
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        // A phone that is off gets it when it comes back, up to two days later.
        TTL: "172800",
        Urgency: "high",
      },
      body: await encryptFor(to, JSON.stringify(message)),
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) console.warn(`[push] ${new URL(to.endpoint).hostname} answered ${res.status} ${(await res.text().catch(() => "")).slice(0, 120)}`);
    return res.status;
  } catch (e) {
    console.warn(`[push] ${new URL(to.endpoint).hostname} failed: ${String(e).slice(0, 120)}`);
    return 0;
  }
}
