"use client";

// Saves chapters to read here, and episodes as video files for the device itself, one at a time, while Mayoi is open.
// What was saved so far is kept, so a download carries on where it stopped after the app was closed. lib/saved.ts holds
// the list, lib/saved-rules.ts the rules.

import { imageUrl } from "./images";
import { fetchPages } from "./manga/client";
import { sourceOf } from "./manga/sources";
import { boxOf, canSave, deleteSaved, dropLeftovers, episodeId, fileUrl, findSaved, INDEX, loadSaved, putSaved, savedId, savedNow, type Saved } from "./saved";
import { isIos } from "./push-client";
import { canDrop, episodeFile, hasRoom, isStale, pictureToSave, piecesOf, placesToTry, SAVE_MANGA_FROM, type SaveFile } from "./saved-rules";
import type { Audio } from "./sources/types";
import type { SavedAnime } from "./state";
import { getPrefs, onPrefsChange } from "./storage";

/** Files fetched side by side. */
const PARALLEL = 6;
const FILE_TIMEOUT_MS = 60_000;
/** While saving, how often the progress is written down (the screen follows every file). */
const NOTE_EVERY_MS = 2000;

/** Why nothing is being saved although something is waiting. */
export type Hold = "offline" | "wifi" | "limit" | null;
let hold: Hold = null;
/** The speed shown is over this long, so it follows the connection without jumping about. */
const SPEED_OVER_MS = 15_000;
/** Bytes per second lately. */
let speed = 0;
export const holdNow = () => hold;
export const speedNow = () => speed;

/** Stops everything for now: the connection is gone, or the storage limit is reached. */
class Stop extends Error {}
/** The device itself is out of space. */
class Full extends Error {}

type Connection = EventTarget & { type?: string };
const connection = () => (navigator as Navigator & { connection?: Connection }).connection;
/** Whether this browser says if it's on Wi-Fi or mobile data (Android does; iPhones and computers don't). */
export const knowsWifi = () => !!connection()?.type;

let unreachable = false;
/** "Connected" can still mean no internet (a plane's or hotel's Wi-Fi), so ask for something small. */
export async function online() {
  if (!navigator.onLine) return false;
  return fetch("/icons/icon-192.png", { method: "HEAD", cache: "no-store" }).then((r) => r.ok, () => false);
}

export const usedBytes = () => savedNow().reduce((n, r) => n + r.bytes, 0);

function whyNot(): Hold {
  const prefs = getPrefs();
  if (!navigator.onLine || unreachable) return "offline";
  if (prefs.dlWifi && connection()?.type === "cellular") return "wifi";
  return hasRoom(usedBytes(), prefs.dlLimit) ? null : "limit";
}

// --- One file, and a list of files ------------------------------------------------

async function saveFile(box: Cache, id: string, file: SaveFile, signal: AbortSignal): Promise<number> {
  const { range } = file;
  for (let attempt = 1; ; attempt++) {
    // This file's own limit, and the whole download's stop.
    const own = new AbortController();
    const stop = () => own.abort();
    const timer = setTimeout(stop, FILE_TIMEOUT_MS);
    signal.addEventListener("abort", stop);
    try {
      // A page you've read may come from the browser's cache. A cover may not: one that the page has shown is in there
      // in a form that can't be read.
      const res = await fetch(file.url, { signal: own.signal, cache: file.url.startsWith("/api/manga/") ? "default" : "no-store", headers: range ? { Range: `bytes=${range.from}-${range.to}` } : {} });
      const type = res.headers.get("content-type") ?? "";
      if (!res.ok || /text\/html|\/json/.test(type)) throw new Error(`answered ${res.status}`);
      if (range && res.headers.get("content-range") !== `bytes ${range.from}-${range.to}/${range.of}`) throw new Error("another piece");
      const data = await res.arrayBuffer();
      if (!data.byteLength || (range && data.byteLength !== range.to - range.from + 1)) throw new Error("cut short");
      await box.put(fileUrl(id, file.name), new Response(data, { headers: { "Content-Type": type || "application/octet-stream", "X-Size": String(data.byteLength) } }));
      return data.byteLength;
    } catch (e) {
      signal.throwIfAborted();
      if ((e as Error).name === "QuotaExceededError") throw new Full();
      if (attempt === 3) throw e;
      await new Promise((r) => setTimeout(r, attempt * 1000));
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
    }
  }
}

/** Saves the files that aren't there yet, keeping `rec` (and the screen) up to date. */
async function saveFiles(rec: Saved, files: SaveFile[], signal: AbortSignal) {
  const box = await caches.open(boxOf(rec.id));
  const have = new Set((await box.keys()).map((r) => new URL(r.url).pathname));
  rec.bytes = (await box.matchAll()).reduce((n, r) => n + Number(r.headers.get("x-size") ?? 0), 0);
  const left = files.filter((f) => !have.has(fileUrl(rec.id, f.name)));
  rec.total = files.length;
  rec.done = files.length - left.length;
  await putSaved({ ...rec });
  const began = Date.now();
  const spent = rec.ms ?? 0;
  const lately = [{ at: began, bytes: rec.bytes }];
  const measure = (now: number) => {
    while (lately.length > 1 && now - lately[0].at > SPEED_OVER_MS) lately.shift();
    speed = (rec.bytes - lately[0].bytes) / Math.max(1, (now - lately[0].at) / 1000);
  };
  let noted = began;
  let failed: unknown;
  const worker = async () => {
    for (let f = left.shift(); f && !failed; f = left.shift()) {
      try {
        // Not `+= await`: six run side by side, and each would add to a number read before the others finished.
        const size = await saveFile(box, rec.id, f, signal);
        rec.bytes += size;
        rec.done++;
        const now = Date.now();
        rec.ms = spent + now - began;
        lately.push({ at: now, bytes: rec.bytes });
        measure(now);
        const note = now - noted > NOTE_EVERY_MS;
        if (note) noted = now;
        // Paused or deleted meanwhile: that is the newer word.
        if (!signal.aborted) void putSaved({ ...rec }, note);
        if (note && whyNot()) throw new Stop();
      } catch (e) {
        failed ??= e;
      }
    }
  };
  // When nothing comes in any more, the speed on the screen has to go down too.
  const tick = setInterval(() => {
    measure(Date.now());
    if (!signal.aborted) void putSaved({ ...rec }, false);
  }, 2000);
  await Promise.all(Array.from({ length: PARALLEL }, worker)).finally(() => clearInterval(tick));
  speed = 0;
  signal.throwIfAborted();
  if (failed) throw failed;
}

/** Start with an empty box unless what's in it is the first part of these very files. */
async function sameOrFresh(rec: Saved, src: string, shape: string) {
  if (rec.src !== src || rec.shape !== shape) {
    await caches.delete(boxOf(rec.id));
    rec.ms = 0;
  }
  Object.assign(rec, { src, shape });
}

/** The cover: nice to have, never a reason to fail. */
async function saveCover(rec: Saved, signal: AbortSignal) {
  const url = rec.item.cover && pictureToSave(imageUrl(rec.item.cover)!);
  if (!url) return;
  const size = await saveFile(await caches.open(boxOf(rec.id)), rec.id, { name: "cover", url }, signal).catch(() => 0);
  signal.throwIfAborted();
  if (!size) return;
  rec.bytes += size;
  rec.cover = fileUrl(rec.id, "cover");
}

// --- A chapter ----------------------------------------------------------------------

async function saveChapter(rec: Saved, chapterId: string, signal: AbortSignal) {
  const first = await fetchPages(chapterId);
  const { pages, strips = {}, group } = (await first.later) ?? first;
  if (!pages.length) throw new Error("no pages");
  // Pictures on another site can be shown but not read from here; the site's own route fetches them.
  const readable = (u: string) => (u.startsWith("/") ? u : `/api/manga/image?u=${encodeURIComponent(u)}`);
  const files: SaveFile[] = [];
  const saved: Pick<Saved, "pages" | "strips"> = { pages: [], strips: {} };
  pages.forEach((url, i) => {
    files.push({ name: `p${i}`, url: readable(url) });
    const page = fileUrl(rec.id, `p${i}`);
    saved.pages!.push(page);
    if (!strips[url]) return;
    files.push({ name: `s${i}`, url: readable(strips[url].src) });
    saved.strips![page] = { src: fileUrl(rec.id, `s${i}`), ratio: strips[url].ratio };
  });
  await sameOrFresh(rec, chapterId, String(files.length));
  await saveFiles(rec, files, signal);
  Object.assign(rec, saved, { group });
}

// --- An episode, as a video file ------------------------------------------------------

export const episodeUrl = (show: SavedAnime["id"], ep: number, audio: Audio) => `/api/download?id=${show}&ep=${ep}&audio=${audio}`;

/** How big an episode's file is, and which copy of it this is. */
export async function fileInfo(url: string, signal?: AbortSignal): Promise<{ size: number; tag: string }> {
  const res = await fetch(url, { headers: { Range: "bytes=0-0" }, cache: "no-store", signal });
  void res.body?.cancel().catch(() => {});
  const size = Number(res.headers.get("content-range")?.split("/")[1]);
  if (!res.ok || !size) throw new Error(`answered ${res.status}`);
  return { size, tag: res.headers.get("etag") ?? "" };
}

async function saveEpisode(rec: Saved, url: string, signal: AbortSignal) {
  const { size, tag } = await fileInfo(url, signal);
  rec.size = size;
  await sameOrFresh(rec, url, `${size} ${tag}`);
  await saveFiles(rec, piecesOf(url, size), signal);
}

/** A finished episode's pieces as the one file they are. */
export async function wholeFile(rec: Saved): Promise<File> {
  const box = await caches.open(boxOf(rec.id));
  const pieces = await Promise.all(Array.from({ length: rec.total }, async (_, i) => (await box.match(fileUrl(rec.id, `f${i}`)))?.blob()));
  const file = new File(pieces.filter((p) => !!p), episodeFile(rec.item.title, rec.number, rec.audio), { type: "video/mp4" });
  if (file.size !== rec.size) throw new Error("pieces are gone");
  return file;
}

async function markGiven(id: string, tapped: boolean) {
  const rec = findSaved(id);
  if (rec) await putSaved({ ...rec, given: Date.now(), tapped: tapped || rec.tapped });
}

/** Puts a finished episode in the device's own downloads: after a tap, or (`tapped` false) as soon as it's here. */
export async function giveFile(rec: Saved, tapped: boolean, ready?: File) {
  const file = ready ?? (await wholeFile(rec).catch(() => null));
  // The browser cleared them to make room: it has to come again.
  if (!file) return void (await putSaved({ ...rec, state: "failed", bytes: 0, done: 0 }));
  const href = URL.createObjectURL(file);
  const link = Object.assign(document.createElement("a"), { href, download: file.name });
  document.body.append(link);
  link.click();
  link.remove();
  // The address stays good while Mayoi is open: the browser may first ask about several files, and wait for the answer.
  await markGiven(rec.id, tapped);
}

/** iPhones and iPads: their own share sheet, with "Save to Files". It only opens right after a tap, so `file` has to be ready. */
export async function shareFile(rec: Saved, file: File) {
  if (!navigator.canShare?.({ files: [file] })) return giveFile(rec, true, file);
  try {
    await navigator.share({ files: [file] });
  } catch (e) {
    if ((e as Error).name === "AbortError") return; // closed it again
    return giveFile(rec, true, file);
  }
  await markGiven(rec.id, true);
}

/** The pieces of episodes the device has had for a while. Their line in the list stays. */
async function dropGiven(full = false) {
  for (const rec of savedNow().filter((r) => r.kind === "file" && r.state === "done" && r.bytes && canDrop(r, Date.now(), full))) {
    await putSaved({ ...rec, bytes: 0 });
    await caches.delete(boxOf(rec.id));
  }
}

// --- The queue ----------------------------------------------------------------------

let job: { id: string; abort: AbortController } | null = null;

/** How long an episode's server is left alone before each go at the rest of it: most trouble is over in a minute. */
const WAITS_S = [0, 5, 15, 30];
const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((ok, no) => {
    const timer = setTimeout(ok, ms);
    signal.addEventListener("abort", () => (clearTimeout(timer), no(signal.reason)), { once: true });
  });

async function saveOne(rec: Saved) {
  const abort = new AbortController();
  job = { id: rec.id, abort };
  speed = 0;
  rec.state = "saving";
  await putSaved({ ...rec });
  // What it was coming from first, so the part already here counts.
  const from = placesToTry(rec);
  try {
    for (const src of from) {
      // The last word on the paid proxy: whatever asked, these servers are the only ones used.
      if (rec.kind === "chapter" && !SAVE_MANGA_FROM.includes(sourceOf(src))) continue;
      // Links run out after a while, so a second go asks for new ones and keeps what is already here.
      for (let go = 0; go < (rec.kind === "file" ? WAITS_S.length : 2); go++) {
        try {
          if (go) void putSaved({ ...rec }, false); // no speed on the screen while it waits
          if (rec.kind === "file") await pause(WAITS_S[go] * 1000, abort.signal);
          await (rec.kind === "file" ? saveEpisode : saveChapter)(rec, src, abort.signal);
          if (rec.kind === "chapter") await saveCover(rec, abort.signal);
          await putSaved({ ...rec, state: "done" });
          if (rec.kind === "file" && !isIos()) await giveFile({ ...rec, state: "done" }, false).catch(() => {});
          return;
        } catch (e) {
          abort.signal.throwIfAborted();
          if (e instanceof Stop || e instanceof Full) throw e;
          if (!(await online())) {
            unreachable = true;
            throw new Stop();
          }
        }
      }
    }
    await putSaved({ ...rec, state: "failed" });
  } catch (e) {
    if (abort.signal.aborted) return; // paused or deleted, which wrote its own state
    if (e instanceof Stop) return void (await putSaved({ ...rec, state: "waiting" }));
    await putSaved({ ...rec, state: "failed" });
  } finally {
    job = null;
  }
}

let running = false;
let later: ReturnType<typeof setTimeout> | undefined;
/** Save whatever is waiting. One tab does the work; another one takes over when that is closed. */
async function run() {
  if (running || !savedNow().some(isWaiting)) return;
  running = true;
  let awake: WakeLockSentinel | null = null;
  // A phone that locks itself stops the download, so the screen stays on while one runs.
  const stayAwake = async () => {
    if (document.visibilityState === "visible") awake = (await navigator.wakeLock?.request("screen").catch(() => null)) ?? null;
  };
  try {
    await navigator.locks.request("mayoi-saving", async () => {
      await keepApp().catch(() => {});
      await stayAwake();
      document.addEventListener("visibilitychange", stayAwake);
      for (;;) {
        const next = savedNow().find(isWaiting);
        // Full of episodes the device already has: those make room first.
        if (next && whyNot() === "limit") await dropGiven(true);
        hold = next ? whyNot() : null;
        if (!next || hold) break;
        await saveOne({ ...next });
      }
    });
  } finally {
    document.removeEventListener("visibilitychange", stayAwake);
    void (awake as WakeLockSentinel | null)?.release().catch(() => {});
    running = false;
  }
  // The views read `hold` when the list changes.
  const waiting = savedNow().find(isWaiting);
  if (waiting) await putSaved({ ...waiting }, false);
  if (waiting && !hold) void run(); // asked for in the moment between
  // A connection can come back without the browser saying so, and episodes the device has make room after a while.
  clearTimeout(later);
  if (hold === "offline" || (hold === "limit" && savedNow().some((r) => r.given && r.bytes))) {
    later = setTimeout(() => {
      unreachable = false;
      void run();
    }, 15_000);
  }
}
const isWaiting = (r: Saved) => r.kind !== "episode" && (r.state === "waiting" || r.state === "saving");

// --- Mayoi itself, for opening without internet ----------------------------------------

const APP = "mayoi-app:";
/**
 * Keeps this version's Downloads page and the scripts it needs, as one set: scripts/app-files.mjs lists them after
 * every build. The page goes in last, and older sets go only after that, so there is always one that works.
 */
async function keepApp() {
  const files = (await (await fetch("/app-files.json", { cache: "no-store" })).json()) as { version: string; files: string[] };
  const name = APP + files.version;
  const box = await caches.open(name);
  if (await box.match("/downloads")) return;
  const have = new Set((await box.keys()).map((r) => new URL(r.url).pathname));
  await box.addAll(files.files.filter((f) => !have.has(f)));
  const page = await fetch("/downloads", { cache: "no-store" });
  // Signed out, it answers with the sign-in page.
  if (!page.ok || page.redirected) throw new Error("no page");
  await box.put("/downloads", page);
  for (const key of await caches.keys()) if (key.startsWith(APP) && key !== name) await caches.delete(key);
}

// --- What the buttons do --------------------------------------------------------------

async function add(records: Saved[]) {
  await loadSaved();
  // Asked for while the tap still counts, which some browsers want: keep these files when space runs short.
  void navigator.storage?.persist?.().catch(() => {});
  for (const rec of records) {
    const had = findSaved(rec.id);
    // An episode the device got earlier can come again.
    const gone = had?.state === "done" && !had.bytes;
    if (had && !gone && had.state !== "failed" && had.state !== "paused") continue;
    await putSaved(had && !gone ? { ...had, from: rec.from, state: "waiting" } : rec);
  }
  void run();
}

const record = (r: Pick<Saved, "id" | "kind" | "item" | "number" | "title" | "from"> & Partial<Saved>, i: number): Saved => ({ state: "waiting", at: Date.now() + i, bytes: 0, done: 0, total: 0, ...r });

export const saveChapters = (manga: SavedAnime, chapters: { id: string; number: string; title: string | null; from: string[] }[]) =>
  add(
    chapters
      .filter((c) => c.from.length)
      .map((c, i) => record({ id: savedId("chapter", manga.id, c.number, c.id), kind: "chapter", item: { ...manga, type: "MANGA" }, number: c.number, title: c.title, from: c.from, chapterId: c.id }, i)),
  );

export const saveEpisodes = (show: SavedAnime, episodes: { number: number; title: string | null }[], audio: Audio) =>
  add(
    episodes.map((e, i) =>
      record({ id: episodeId(show.id, e.number, audio), kind: "file", item: show, number: String(e.number), title: e.title, from: [episodeUrl(show.id, e.number, audio)], audio }, i),
    ),
  );

export async function pauseSaving(id: string) {
  if (job?.id === id) job.abort.abort();
  const rec = findSaved(id);
  if (rec && isWaiting(rec)) await putSaved({ ...rec, state: "paused" });
}

export async function resumeSaving(id: string) {
  const rec = findSaved(id);
  if (rec && (rec.state === "paused" || rec.state === "failed")) await putSaved({ ...rec, state: "waiting" });
  unreachable = false;
  void run();
}

export async function removeSaved(ids: string[]) {
  if (job && ids.includes(job.id)) job.abort.abort();
  await deleteSaved(ids);
  void run(); // there may be room again
}

let started = false;
/** On opening Mayoi, when something was ever saved: clear what's finished, then carry on with what isn't. */
export async function startDownloads() {
  if (started || !canSave() || !(await caches.has(INDEX))) return;
  started = true;
  await loadSaved();
  // Episodes used to be saved here to watch in Mayoi. Nothing finishes a half-saved one any more; finished ones stay until you delete them.
  await deleteSaved(savedNow().filter((r) => r.kind === "episode" && r.state !== "done").map((r) => r.id));
  const tidy = () => {
    const old = getPrefs().dlDelete ? savedNow().filter((r) => isStale(r, Date.now())) : [];
    if (old.length) void deleteSaved(old.map((r) => r.id));
    void dropGiven();
  };
  tidy();
  void dropLeftovers().catch(() => {});
  const again = () => {
    unreachable = false;
    void run();
  };
  window.addEventListener("online", again);
  connection()?.addEventListener("change", again);
  onPrefsChange(again);
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && (tidy(), again()));
  if (savedNow().length) await keepApp().catch(() => {});
  void run();
}
