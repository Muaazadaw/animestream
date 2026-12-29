"use client";

// Saves chapters and episodes to this device, one at a time, while Mayoi is open. What was saved so far is kept, so a
// download carries on where it stopped after the app was closed. lib/saved.ts holds the list, lib/saved-rules.ts the rules.

import { imageUrl } from "./images";
import { fetchPages } from "./manga/client";
import { sourceOf } from "./manga/sources";
import { boxOf, canSave, deleteSaved, dropLeftovers, fileUrl, findSaved, INDEX, loadSaved, putSaved, savedId, savedNow, type Saved } from "./saved";
import { hasRoom, isStale, localMaster, localPlaylist, pickStreams, pictureToSave, placesToTry, SAVE_MANGA_FROM, type SaveFile } from "./saved-rules";
import type { Stream } from "./sources/types";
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
/** Bytes per second lately, for "2 min left". */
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
  for (let attempt = 1; ; attempt++) {
    // This file's own limit, and the whole download's stop.
    const own = new AbortController();
    const stop = () => own.abort();
    const timer = setTimeout(stop, FILE_TIMEOUT_MS);
    signal.addEventListener("abort", stop);
    try {
      // A page you've read may come from the browser's cache. The rest may not: video would push everything else out of
      // it, and a cover that the page has shown is in there in a form that can't be read.
      const res = await fetch(file.url, { signal: own.signal, cache: file.url.startsWith("/api/manga/") ? "default" : "no-store" });
      const type = res.headers.get("content-type") ?? "";
      if (!res.ok || /text\/html|\/json/.test(type)) throw new Error(`answered ${res.status}`);
      const data = await res.arrayBuffer();
      if (!data.byteLength || (file.name.endsWith(".vtt") && !new TextDecoder().decode(data).includes("-->"))) throw new Error("empty");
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
  const before = rec.bytes;
  let noted = began;
  let failed: unknown;
  const worker = async () => {
    for (let f = left.shift(); f && !failed; f = left.shift()) {
      try {
        const size = await saveFile(box, rec.id, f, signal).catch((e) => {
          if (f!.optional && !(e instanceof Full) && !signal.aborted) return 0;
          throw e;
        });
        rec.bytes += size;
        rec.done++;
        speed = (rec.bytes - before) / Math.max(1, (Date.now() - began) / 1000);
        const note = Date.now() - noted > NOTE_EVERY_MS;
        if (note) noted = Date.now();
        // Paused or deleted meanwhile: that is the newer word.
        if (!signal.aborted) void putSaved({ ...rec }, note);
        if (note && whyNot()) throw new Stop();
      } catch (e) {
        failed ??= e;
      }
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  signal.throwIfAborted();
  if (failed) throw failed;
}

/** Start with an empty box unless what's in it is the first part of these very files. */
async function sameOrFresh(rec: Saved, src: string, shape: string) {
  if (rec.src !== src || rec.shape !== shape) await caches.delete(boxOf(rec.id));
  Object.assign(rec, { src, shape });
}

/** The cover, and a show's wide picture: nice to have, never a reason to fail. */
async function savePictures(rec: Saved, signal: AbortSignal) {
  const box = await caches.open(boxOf(rec.id));
  for (const [name, from] of [["cover", rec.item.cover], ["art", rec.kind === "episode" ? rec.item.banner : null]] as const) {
    const url = from && pictureToSave(imageUrl(from)!);
    if (!url) continue;
    const size = await saveFile(box, rec.id, { name, url }, signal).catch(() => 0);
    signal.throwIfAborted();
    if (!size) continue;
    rec.bytes += size;
    rec[name] = fileUrl(rec.id, name);
  }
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

// --- An episode ----------------------------------------------------------------------

async function text(url: string, signal: AbortSignal): Promise<{ body: string; base: string }> {
  const res = await fetch(url, { signal, cache: "no-store" });
  if (!res.ok) throw new Error(`answered ${res.status}`);
  return { body: await res.text(), base: res.url };
}

async function saveEpisode(rec: Saved, server: string, signal: AbortSignal) {
  const ask = `/api/stream?id=${rec.item.id}&ep=${rec.number}&source=${server}&audio=${rec.audio}`;
  const res = await fetch(ask, { signal });
  if (!res.ok) throw new Error(`answered ${res.status}`);
  const stream = (await res.json()) as Stream;
  let last: unknown = new Error("nothing to save");
  for (const source of stream.sources.filter((s) => s.type === "hls")) {
    try {
      const master = await text(new URL(source.url, location.href).href, signal);
      const pick = pickStreams(master.body, master.base, stream.audioLang);
      const playlist = async (url: string, prefix: string) => {
        const got = await text(url, signal);
        return localPlaylist(got.body, got.base, prefix);
      };
      const video = pick ? await playlist(pick.video, "v") : localPlaylist(master.body, master.base, "v");
      const sound = pick?.audio ? await playlist(pick.audio, "a") : null;
      // Subtitles in their own file are saved with it, and it doesn't count as saved without the main one.
      const captions = source.hardSub ? [] : (stream.subtitles ?? []);
      if (!source.hardSub && rec.audio === "sub" && !captions.length) throw new Error("no subtitles");
      const main = Math.max(0, captions.findIndex((t) => t.default));
      const files = [
        ...video.files,
        ...(sound?.files ?? []),
        ...captions.map((t, i) => ({ name: `c${i}.vtt`, url: t.url, optional: i !== main || rec.audio === "dub" })),
      ];
      await sameOrFresh(rec, server, `${files.length} ${Math.round(video.seconds)}`);
      await saveFiles(rec, files, signal);
      const box = await caches.open(boxOf(rec.id));
      const write = (name: string, body: string) =>
        box.put(fileUrl(rec.id, name), new Response(body, { headers: { "Content-Type": "application/vnd.apple.mpegurl" } }));
      await write("video.m3u8", video.text);
      if (sound) await write("audio.m3u8", sound.text);
      await write("master.m3u8", localMaster(pick?.info ?? "BANDWIDTH=2000000", !!sound));
      const has = await Promise.all(captions.map((_, i) => box.match(fileUrl(rec.id, `c${i}.vtt`))));
      rec.stream = {
        sources: [{ url: fileUrl(rec.id, "master.m3u8"), type: "hls", hardSub: source.hardSub }],
        subtitles: captions.flatMap((t, i) => (has[i] ? [{ ...t, url: fileUrl(rec.id, `c${i}.vtt`) }] : [])),
        captionsOff: rec.audio === "dub",
        intro: stream.intro,
        outro: stream.outro,
      };
      rec.soft = !source.hardSub;
      return;
    } catch (e) {
      signal.throwIfAborted();
      if (e instanceof Stop || e instanceof Full) throw e;
      last = e;
    }
  }
  throw last;
}

// --- The queue ----------------------------------------------------------------------

let job: { id: string; abort: AbortController } | null = null;

/** How long to leave a server alone before each go at the rest of an episode. */
const WAITS_S = [0, 5, 15, 40];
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
      // Part of an episode is here: a server that stops answering is worth waiting for, and not worth starting over on
      // another one for, unless you asked again after that failed too.
      const stay = () => rec.kind === "episode" && rec.src === src && rec.done > 0 && !rec.retried;
      // Links run out after a while, so a second go asks for new ones and keeps what is already here.
      for (let go = 0; go < (stay() ? WAITS_S.length : 2); go++) {
        if (stay()) await pause(WAITS_S[go] * 1000, abort.signal);
        try {
          await (rec.kind === "chapter" ? saveChapter : saveEpisode)(rec, src, abort.signal);
          await savePictures(rec, abort.signal);
          await putSaved({ ...rec, state: "done" });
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
      if (stay()) break;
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
}
const isWaiting = (r: Saved) => r.state === "waiting" || r.state === "saving";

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
    if (had && had.state !== "failed" && had.state !== "paused") continue;
    await putSaved(had ? { ...had, from: rec.from, state: "waiting" } : rec);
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

export const saveEpisodes = (show: SavedAnime, episodes: { number: number; title: string | null; from: string[] }[], audio: "sub" | "dub", soft: boolean, last: number) =>
  add(
    episodes
      .filter((e) => e.from.length)
      .map((e, i) => record({ id: savedId("episode", show.id, String(e.number)), kind: "episode", item: show, number: String(e.number), title: e.title, from: e.from, audio, soft, last }, i)),
  );

export async function pauseSaving(id: string) {
  if (job?.id === id) job.abort.abort();
  const rec = findSaved(id);
  if (rec && isWaiting(rec)) await putSaved({ ...rec, state: "paused" });
}

export async function resumeSaving(id: string) {
  const rec = findSaved(id);
  if (rec && (rec.state === "paused" || rec.state === "failed")) await putSaved({ ...rec, state: "waiting", retried: rec.state === "failed" });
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
  const tidy = () => {
    const old = getPrefs().dlDelete ? savedNow().filter((r) => isStale(r, Date.now())) : [];
    if (old.length) void deleteSaved(old.map((r) => r.id));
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
