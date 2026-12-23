"use client";

// Phone notifications on this device: turning them on and off, and keeping the sign-up alive (lib/push.ts sends them).

const CHECKED_KEY = "as:push-checked";
/** Someone said no here, in Settings or when asked: this device isn't signed up again until they switch it on. */
const OFF_KEY = "as:push-off";
/** The question on entering was answered (components/PushPrompt.tsx). */
const ASKED_KEY = "as:push-asked";
/** The Home Screen steps were shown in Safari. Its own key, so it can never keep the installed app from asking. */
const STEPS_KEY = "as:push-steps";

export const PUSH_BLOCKED = "Notifications from Mayoi are blocked on this device. Allow them in your browser's or phone's settings for this site, then turn them on under Settings → Notifications.";

/** "install": an iPhone or iPad, where only the Home Screen app can have them. */
export type PushState = "on" | "off" | "blocked" | "install" | "none";

export const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.userAgent.includes("Mac") && navigator.maxTouchPoints > 1);

async function subscription(): Promise<PushSubscription | null> {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) return null;
  return (await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription()) ?? null;
}

export async function pushState(): Promise<PushState> {
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
    return isIos() && !window.matchMedia("(display-mode: standalone)").matches ? "install" : "none";
  }
  if (Notification.permission === "denied") return "blocked";
  return (await subscription()) ? "on" : "off";
}

/** The site's public key, needed to sign up. */
export async function pushKey(): Promise<string> {
  const r = await fetch("/api/push", { cache: "no-store" });
  if (!r.ok) throw new Error("Couldn't reach Mayoi. Try again in a moment.");
  return ((await r.json()) as { key: string }).key;
}

const toBytes = (key: string) => Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

/** Signs this device up with the browser (again, if that was for another site key) and tells the server. */
async function signUp(key: string, hello: boolean) {
  const reg = await navigator.serviceWorker.ready;
  const want = toBytes(key);
  let sub = await reg.pushManager.getSubscription();
  const had = new Uint8Array(sub?.options.applicationServerKey ?? new ArrayBuffer(0));
  if (sub && had.join() !== want.join()) {
    await sub.unsubscribe();
    sub = null;
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: want });
  const r = await fetch("/api/push", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...sub.toJSON(), hello }),
  });
  if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? "Couldn't turn notifications on.");
}

/** Call straight from the tap: Safari only asks for permission then, which is why the key is fetched beforehand. */
export async function turnOnPush(key: string) {
  if ((await Notification.requestPermission()) !== "granted") return;
  localStorage.removeItem(OFF_KEY);
  await navigator.serviceWorker.register("/sw.js");
  try {
    await signUp(key, true);
  } catch (e) {
    await turnOffPush();
    throw e;
  }
}

export async function turnOffPush() {
  const sub = await subscription();
  if (!sub) return;
  await fetch("/api/push", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ endpoint: sub.endpoint }) }).catch(() => null);
  // Even if the server missed it: the address stops working, and is dropped the next time something is sent to it.
  await sub.unsubscribe();
}

/** Settings' switch. Logging out only calls turnOffPush, so signing in again brings them back. */
export async function switchOffPush() {
  localStorage.setItem(OFF_KEY, "1");
  await turnOffPush();
}

/**
 * What to ask on entering: "off" to turn them on here, "install" for the Home Screen steps, null for nothing (on,
 * refused, not possible, or already answered). Throws when signed out.
 */
export async function pushOffer(): Promise<{ state: "off" | "install"; key: string } | null> {
  const state = await pushState();
  if (state === "install") return localStorage.getItem(STEPS_KEY) ? null : { state, key: "" };
  // Already allowed: keepPush signs it up without asking.
  if (state !== "off" || Notification.permission === "granted" || localStorage.getItem(ASKED_KEY) || localStorage.getItem(OFF_KEY)) return null;
  return { state, key: await pushKey() };
}

/** The question isn't asked again on this device. */
export function answeredPush(state: "off" | "install", no: boolean) {
  if (state === "install") return localStorage.setItem(STEPS_KEY, "1");
  localStorage.setItem(ASKED_KEY, "1");
  if (no) localStorage.setItem(OFF_KEY, "1");
}

/** The number on the app's icon (public/sw.js counts it) goes once Mayoi is open. */
export function clearPushCount() {
  void navigator.clearAppBadge?.().catch(() => {});
  if ("caches" in window) void caches.open("mayoi-offline-v1").then((c) => c.delete("/__new"), () => {});
}

/**
 * Notifications are on unless someone says no, so a device that already allows them is signed up without being asked.
 * One that is signed up is renewed once a day: browsers change addresses, and the server may have lost its copy.
 */
export async function keepPush() {
  try {
    if (!("Notification" in window) || Notification.permission !== "granted" || localStorage.getItem(OFF_KEY)) return;
    const state = await pushState();
    if (state === "none" || (state === "on" && Date.now() - Number(localStorage.getItem(CHECKED_KEY) ?? 0) < 86_400_000)) return;
    await signUp(await pushKey(), false);
    localStorage.setItem(CHECKED_KEY, String(Date.now()));
  } catch {
    // signed out or offline: tried again on the next visit
  }
}
