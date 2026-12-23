"use client";

// Keeps this browser's library in step with the signed-in account, so
// "continue watching", positions and lists follow the viewer across devices.
// Pulls on load, on focus and every 5 minutes; pushes shortly after local changes
// (and right away when the tab is hidden or closed).

import { useEffect, useState } from "react";
import { clearLibrary, exportState, getProfile, importState, LOCAL_CHANGE_EVENT, setProfile } from "./storage";
import { turnOffPush } from "./push-client";
import { changedSince, type LibraryState } from "./state";

export const AUTH_EVENT = "as:auth";
export type SyncStatus = "idle" | "syncing" | "synced" | "error" | "offline";

let user: string | null | undefined; // undefined = not known yet (not checked, or the check didn't get through)
let createdAt: number | null = null;
/** AniList display name of the signed-in account. */
let display: string | null = null;
let status: SyncStatus = "idle";
let lastSynced = 0;
/** When the last sync that worked was sent: the account has every change made here before it. */
let sentUpTo = 0;
let pushTimer: ReturnType<typeof setTimeout> | null = null;
let started = false;
/** Longest a visible tab goes without syncing when nothing changes locally. */
const IDLE_SYNC_MS = 5 * 60_000;

function emit() {
  window.dispatchEvent(new Event(AUTH_EVENT));
}

function setStatus(s: SyncStatus) {
  status = s;
  if (s === "synced") lastSynced = Date.now();
  emit();
}

const OWNER_KEY = "as:library-owner";

/**
 * The library in this browser belongs to one account. Signing in as a different
 * one starts from that account's own library instead of merging the last
 * person's list into it.
 */
function claimLibrary(account: string) {
  try {
    const owner = localStorage.getItem(OWNER_KEY);
    if (owner && owner !== account) {
      clearLibrary();
      sentUpTo = 0;
    }
    localStorage.setItem(OWNER_KEY, account);
  } catch {
    /* storage unavailable */
  }
}

export async function refreshUser(): Promise<string | null> {
  try {
    const r = await fetch("/api/auth", { cache: "no-store" });
    if (!r.ok) throw new Error(String(r.status));
    const data = (await r.json()) as { user: string | null; createdAt?: number | null; display?: string | null; removed?: boolean };
    if (data.removed) {
      window.location.href = "/gate";
      return null;
    }
    user = data.user;
    if (user) claimLibrary(user);
    createdAt = data.createdAt ?? null;
    display = data.display ?? null;
  } catch {
    // Offline or a passing error, which says nothing about the login: catchUp() asks again.
  }
  emit();
  return user ?? null;
}

/** Send this browser's library and take back the merged result. */
export async function syncNow(): Promise<void> {
  if (!user) return;
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = null;
  setStatus("syncing");
  const at = Date.now();
  try {
    const r = await fetch("/api/sync", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(exportState()),
    });
    if (r.status === 401) {
      user = null;
      setStatus("idle");
      return;
    }
    if (!r.ok) throw new Error(String(r.status));
    importState((await r.json()) as LibraryState);
    sentUpTo = at;
    setStatus("synced");
  } catch {
    setStatus(navigator.onLine ? "error" : "offline");
  }
}

/** At most one push every 15 s while watching (positions are saved every 5 s). */
function schedulePush() {
  if (!user || pushTimer) return;
  pushTimer = setTimeout(syncNow, 15_000);
}

/**
 * Last-chance push when the tab goes away, so the other device sees the latest position. Only what's new: browsers
 * refuse a request over 64 KB if it is to outlive its page, and a whole library soon is.
 */
function flush() {
  if (!user || (!pushTimer && status !== "syncing")) return;
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = null;
  const body = new Blob([JSON.stringify(changedSince(exportState(), sentUpTo))], { type: "application/json" });
  // Still too big (nothing synced yet on this page): a normal request, which gets through when the tab is only hidden.
  fetch("/api/sync", { method: "PUT", body, keepalive: body.size < 60_000 }).catch(() => {});
}

/** Sync, first finding out who is signed in if that didn't work when the page opened. */
async function catchUp() {
  if (user === undefined) await refreshUser();
  await syncNow();
}

export function startSync() {
  if (started) return;
  started = true;
  void catchUp();
  window.addEventListener(LOCAL_CHANGE_EVENT, schedulePush);
  window.addEventListener("focus", () => Date.now() - lastSynced > 10_000 && catchUp());
  window.addEventListener("online", () => catchUp());
  document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && flush());
  window.addEventListener("pagehide", flush);
  // Changes here are pushed within 15 s and coming back to the tab pulls, so the timer is only a
  // safety net for another device's changes on a tab left open: at most every 5 minutes.
  setInterval(() => document.visibilityState === "visible" && (user === undefined || Date.now() - lastSynced > IDLE_SYNC_MS) && catchUp(), 60_000);
}

/** Create a local account (after an invite) or sign in to one. Returns an error, or null on success. */
export async function loginLocal(action: "signup" | "login" | "reset", username: string, password: string, newPassword?: string): Promise<{ error: string; needsInvite?: boolean } | null> {
  const r = await fetch("/api/auth", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, username, password, newPassword }),
  });
  const data = (await r.json().catch(() => ({}))) as { user?: string; error?: string; needsInvite?: boolean };
  if (!r.ok) return { error: data.error ?? "Something went wrong.", needsInvite: data.needsInvite };
  user = data.user ?? null;
  if (user) claimLibrary(user);
  emit();
  await syncNow();
  return null;
}

/**
 * Sign in with an AniList access token. Returns an error message, or null on
 * success. A first-time AniList user needs an invite entered beforehand.
 */
export async function loginWithAniList(token: string): Promise<{ error: string; needsInvite?: boolean } | null> {
  const r = await fetch("/api/auth", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "anilist", token }),
  });
  const data = (await r.json().catch(() => ({}))) as { user?: string; error?: string; needsInvite?: boolean };
  if (!r.ok) return { error: data.error ?? "Something went wrong.", needsInvite: data.needsInvite };
  user = data.user ?? null;
  if (user) claimLibrary(user);
  void refreshUser(); // picks up the account's join date
  emit();
  // First sign-in on this device: upload what's here and pull what's there.
  await syncNow();
  return null;
}

export async function logout() {
  await syncNow();
  // This account's notifications must not keep coming to a device it signed out of.
  await turnOffPush().catch(() => {});
  await fetch("/api/auth", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "logout" }) });
  user = null;
  setStatus("idle");
  // The whole site needs an account, so go back to the sign-in screen.
  window.location.href = "/gate";
}

export function useAccount() {
  // Always start "unknown" so the server render and the first client render match.
  const [state, setState] = useState<{
    user: string | null | undefined;
    display: string | null;
    createdAt: number | null;
    status: SyncStatus;
    lastSynced: number;
  }>({ user: undefined, display: null, createdAt: null, status: "idle", lastSynced: 0 },
  );
  useEffect(() => {
    const update = () => setState({ user, display, createdAt, status, lastSynced });
    update();
    window.addEventListener(AUTH_EVENT, update);
    return () => window.removeEventListener(AUTH_EVENT, update);
  }, []);
  return state;
}

/** Import a public AniList / MAL list into this browser (and the account, if signed in). */
export async function importList(service: "anilist" | "mal", username: string) {
  const r = await fetch("/api/import", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ service, username }),
  });
  const data = (await r.json().catch(() => ({}))) as {
    error?: string;
    state?: Partial<LibraryState>;
    counts?: Record<string, number>;
    total?: number;
    avatar?: string | null;
  };
  if (!r.ok || !data.state) throw new Error(data.error ?? "Import failed.");
  importState(data.state, true);
  // Use the AniList avatar until the viewer picks their own.
  if (data.avatar && !getProfile().avatar) setProfile({ avatar: data.avatar });
  if (user) await syncNow();
  return { counts: data.counts ?? {}, total: data.total ?? 0, ids: Object.keys(data.state.lists ?? {}).map(Number) };
}
