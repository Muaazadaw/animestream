"use client";

// Phone notifications on this device: turning them on and off, and keeping the sign-up alive (lib/push.ts sends them).

const CHECKED_KEY = "as:push-checked";

/** "install": an iPhone or iPad, where only the Home Screen app can have them. */
export type PushState = "on" | "off" | "blocked" | "install" | "none";

async function subscription(): Promise<PushSubscription | null> {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) return null;
  return (await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription()) ?? null;
}

export async function pushState(): Promise<PushState> {
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
    const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.userAgent.includes("Mac") && navigator.maxTouchPoints > 1);
    return ios && !window.matchMedia("(display-mode: standalone)").matches ? "install" : "none";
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

/** Once a day, for a device that has them on: browsers change addresses, and the server may have lost its copy. */
export async function keepPush() {
  try {
    if (Date.now() - Number(localStorage.getItem(CHECKED_KEY) ?? 0) < 86_400_000 || (await pushState()) !== "on") return;
    await signUp(await pushKey(), false);
    localStorage.setItem(CHECKED_KEY, String(Date.now()));
  } catch {
    // signed out or offline: tried again on the next visit
  }
}
