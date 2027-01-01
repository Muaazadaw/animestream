"use client";

// What is saved on this device. Each download has a record in a small database (INDEX) and its files in a cache of
// its own, so deleting it drops everything at once. public/sw.js answers /saved/<id>/<file> from there, which is why
// the ordinary reader can use the files like any other address. lib/downloads.ts does the saving.

import { useSyncExternalStore } from "react";
import type { Chapter } from "./manga/mangadex";
import type { Audio } from "./sources/types";
import type { MediaId, SavedAnime } from "./state";

export const INDEX = "mayoi-saved";
export const boxOf = (id: string) => `mayoi-saved:${id}`;
export const fileUrl = (id: string, name: string) => `/saved/${id}/${name}`;

export type Saved = {
  id: string;
  /**
   * "file": an episode as a video file, which is here only until the device has it. "episode": one saved to watch in
   * Mayoi, which it doesn't do any more; those can only be deleted.
   */
  kind: "chapter" | "episode" | "file";
  /** The manga or show, as the lists and history keep it. */
  item: SavedAnime;
  number: string;
  title: string | null;
  state: "waiting" | "saving" | "paused" | "failed" | "done";
  /** When it was asked for: they are saved in this order. */
  at: number;
  bytes: number;
  /** Files saved so far, out of. */
  done: number;
  total: number;
  /** How long it has been downloading, waits and pauses left out. */
  ms?: number;
  /** When it was read to the end, after being saved ("Delete when finished"). */
  finishedAt?: number;
  /** Where it may come from, in order: chapter ids. */
  from: string[];
  /** Which one it came from, and what that looked like: carrying on later only works with the same files. */
  src?: string;
  shape?: string;
  cover?: string;
  /** A chapter: the one it stands for in the list, and its pages. */
  chapterId?: string;
  pages?: string[];
  strips?: Record<string, { src: string; ratio: number }>;
  group?: string | null;
  /** An episode's file: its sound, its full size, and when it was handed to the device, `tapped` or by itself (`bytes` goes to 0 later). */
  audio?: Audio;
  size?: number;
  given?: number;
  tapped?: boolean;
};

export const savedId = (kind: Saved["kind"], media: MediaId, number: string, fallback = "") =>
  `${kind[0]}-${media}-${Number.isFinite(parseFloat(number)) ? parseFloat(number) : fallback}`.replace(/[^\w.-]/g, "_");

export const episodeId = (show: MediaId, ep: number | string, audio: Audio) => `${savedId("file", show, String(ep))}-${audio}`;

/** Whether this browser can save anything (the service worker has to be there to hand it back). */
export const canSave = () => typeof window !== "undefined" && "serviceWorker" in navigator && "caches" in window && "locks" in navigator;

let list: Saved[] | null = null;
let loading: Promise<Saved[]> | null = null;
const listeners = new Set<() => void>();
const channel = typeof window !== "undefined" && "BroadcastChannel" in window ? new BroadcastChannel("mayoi-saved") : null;

let opened: Promise<IDBDatabase> | null = null;
/**
 * The records are in a database, not beside the files: there a change happens whole or not at all. In a cache the old
 * copy goes before the new one is in, and a phone that closed Mayoi in between lost the download from the list.
 */
async function records<T>(mode: IDBTransactionMode, ask: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  opened ??= new Promise((ok, no) => {
    const open = indexedDB.open(INDEX, 1);
    open.onupgradeneeded = () => open.result.createObjectStore("records", { keyPath: "id" });
    open.onsuccess = () => ok(open.result);
    open.onerror = () => ((opened = null), no(open.error));
  });
  const change = (await opened).transaction("records", mode);
  const answer = ask(change.objectStore("records"));
  return new Promise((ok, no) => {
    change.oncomplete = () => ok(answer.result);
    change.onabort = () => no(change.error);
  });
}

/** Tell this tab's views; the array is new each time so React sees it. */
function show(next: Saved[]) {
  list = next.sort((a, b) => a.at - b.at);
  listeners.forEach((fn) => fn());
}

async function read(): Promise<Saved[]> {
  return canSave() && (await caches.has(INDEX)) ? records("readonly", (s) => s.getAll()) : [];
}

/** Drops files that no record knows any more: a delete that was cut short. */
export async function dropLeftovers() {
  const boxes = (await caches.keys()).filter((k) => k.startsWith(boxOf("")));
  // Read after the boxes: a record is there before its box is, so a download another tab just began isn't one of these.
  const known = new Set((await read()).map((r) => boxOf(r.id)));
  await Promise.all(boxes.filter((k) => !known.has(k)).map((k) => caches.delete(k)));
}

/** Every download, read once and kept up to date after that (another tab's changes included). */
export function loadSaved(): Promise<Saved[]> {
  if (list) return Promise.resolve(list);
  loading ??= read()
    .catch(() => [])
    .then((all) => {
      show(all);
      return list!;
    });
  return loading;
}

channel?.addEventListener("message", () => {
  if (list) void read().then(show, () => {});
});

export const savedNow = () => list ?? [];
export const findSaved = (id: string) => savedNow().find((r) => r.id === id);

/** Change a download here only: its progress, many times a second. `keep` also writes it down for next time. */
export async function putSaved(rec: Saved, keep = true) {
  show([...savedNow().filter((r) => r.id !== rec.id), rec]);
  if (!keep) return;
  await caches.open(INDEX); // empty: it says there are downloads
  await records("readwrite", (s) => s.put(rec));
  channel?.postMessage(0);
}

export async function deleteSaved(ids: string[]) {
  show(savedNow().filter((r) => !ids.includes(r.id)));
  for (const id of ids) {
    await records("readwrite", (s) => s.delete(id));
    await caches.delete(boxOf(id));
  }
  channel?.postMessage(0);
}

/** The downloads, live. Null until they have been read. */
export function useSaved(): Saved[] | null {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      void loadSaved();
      return () => listeners.delete(fn);
    },
    () => list,
    () => null,
  );
}

/** Note that a saved chapter was finished just now, or (`false`) is open again and must stay. */
export function markFinished(id: string, finished = true) {
  const rec = findSaved(id);
  if (rec?.state === "done" && !!rec.finishedAt !== finished) void putSaved({ ...rec, finishedAt: finished ? Date.now() : undefined });
}

/** The saved copy of a chapter, by its id in the chapter list. Without the service worker there is nothing to hand its files over. */
export async function savedChapter(chapterId: string): Promise<Saved | undefined> {
  if (!canSave() || !navigator.serviceWorker.controller) return;
  return (await loadSaved()).find((r) => r.kind === "chapter" && r.state === "done" && (r.chapterId === chapterId || r.src === chapterId));
}

/** A manga's saved chapters as the reader's list, oldest first. */
export const chaptersOf = (all: Saved[], media: MediaId): Chapter[] =>
  all
    .filter((r) => r.kind === "chapter" && r.state === "done" && String(r.item.id) === String(media))
    .sort((a, b) => parseFloat(a.number) - parseFloat(b.number))
    .map((r) => ({ id: r.chapterId!, number: r.number, title: r.title, pages: r.pages!.length, group: r.group ?? null, publishedAt: null }));
