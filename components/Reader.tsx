"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  alternatives,
  DEFAULT_READER_PREFS,
  fetchPages,
  getReaderPrefs,
  recordSourceSpeed,
  saveReaderPrefs,
  sortChapters,
  useChapters,
  type Chapter,
  type ChapterPages as Pages,
  type ReaderPrefs,
} from "@/lib/manga/client";
import { placeAfterJoin } from "@/lib/manga/cut";
import { ACTIVE_SOURCES, numberInId, sourceName, sourceOf } from "@/lib/manga/sources";
import { perfTier } from "@/lib/device";
import { markFinished, savedChapter, savedId } from "@/lib/saved";
import { getLists, getPrefs, markChapterRead, readTo, type MediaId, type SavedAnime } from "@/lib/storage";
import { backToManga } from "@/lib/nav";
import { Icon } from "./Menu";
import { useSheet } from "./useSheet";
import { useGlide } from "./Motion";

type Panel = "chapters" | "settings" | "help" | null;

const CHAPTERS_PER_PAGE = 50;

// Pages from most scraped sources come through our image proxy. If it fails, try the image directly.
const PROXY = "/api/manga/image?u=";
function fallBackToDirect(img: HTMLImageElement, src: string): boolean {
  // The other way round, components/ImageRescue has just sent this one through the proxy: it only failed if that does too.
  if (img.dataset.rescued === "1") {
    img.dataset.rescued = "2";
    return true;
  }
  if (!src.startsWith(PROXY) || img.dataset.direct) return false;
  img.dataset.direct = "1";
  img.src = decodeURIComponent(src.slice(PROXY.length));
  return true;
}

// A chapter whose first page hasn't shown after this long opens from another source instead
// (Settings → Reading). Chapter ids already given up on, and the note to show after switching,
// outlive the reader remounting for the new chapter.
const SLOW_MS = 10_000;
const gaveUp = new Set<string>();
let switchNote: string | null = null;

// Page zoom range, in %, and how far + / − move it.
const ZOOM_MIN = 50;
const ZOOM_MAX = 300;
const ZOOM_STEP = 10;

// Two taps this close together, in time and on screen, count as a double tap.
const DOUBLE_TAP_MS = 280;
const DOUBLE_TAP_PX = 40;

/**
 * Your place in a chapter, kept in this tab's session storage (which survives the phone reloading
 * the tab): page `i` of the strip and the fraction `f` of it scrolled past, or `page` when reading
 * a page at a time, out of `n` pages. Only the latest chapter's place is kept, for a few hours.
 */
type SavedPlace = { id: string; i: number; f: number; page: number; n?: number; at?: number };
const PLACE_KEY = "mayoi:reader-place";
const PLACE_FOR_MS = 3 * 3600_000;

/** A chapter in the long strip, which holds the ones above and below the one being read too, so scrolling on just continues. */
type Section = {
  id: string;
  data: Pages;
  /** Once it's well above the screen: its height, which stands in for its pictures (phones have little memory). */
  height?: number;
  /** When it was scrolled out of: how many of its pages were allowed to load. */
  limit?: number;
};
/** Pages of the next chapter that load before you scroll into it. */
const AHEAD = 4;
const sectionId = (id: string) => `chapter-${id}`;

function readPlace(id: string): SavedPlace | null {
  try {
    const p = JSON.parse(sessionStorage.getItem(PLACE_KEY) ?? "null") as SavedPlace | null;
    return p?.id === id && Date.now() - (p.at ?? 0) < PLACE_FOR_MS && (p.i > 0 || p.f > 0 || p.page > 0) ? p : null;
  } catch {
    return null;
  }
}

function savePlace(p: SavedPlace) {
  try {
    sessionStorage.setItem(PLACE_KEY, JSON.stringify({ ...p, at: Date.now() }));
  } catch {}
}

/** The page of the strip at the top of the screen, and how much of it is scrolled past. */
function topOfStrip(strip: HTMLElement | null): { i: number; f: number } | null {
  for (const [i, el] of [...(strip?.children ?? [])].entries()) {
    const r = el.getBoundingClientRect();
    if (r.bottom > 0) return { i, f: r.height ? Math.max(0, -r.top / r.height) : 0 };
  }
  return null;
}

/** One page: its picture, or both pieces of a page its source cut in two, which are sized and moved as one. */
function PageImage({
  strip,
  onShown,
  ...img
}: Omit<React.ImgHTMLAttributes<HTMLImageElement>, "onLoad"> & {
  strip?: { src: string; ratio: number };
  onShown: (page: HTMLElement, img: HTMLImageElement) => void;
}) {
  // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text
  if (!strip) return <img {...img} referrerPolicy="no-referrer" draggable={false} onLoad={(e) => onShown(e.currentTarget, e.currentTarget)} />;
  return (
    <figure className="reader__cut" style={{ aspectRatio: strip.ratio, "--ratio": strip.ratio } as React.CSSProperties}>
      {/* eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text */}
      <img {...img} referrerPolicy="no-referrer" draggable={false} onLoad={(e) => onShown(e.currentTarget.parentElement!, e.currentTarget)} />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={img.src && strip.src} alt="" referrerPolicy="no-referrer" draggable={false} />
    </figure>
  );
}

function ago(iso: string | null) {
  if (!iso) return "";
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  if (s < 86400 * 30) return `${Math.round(s / 86400)}d ago`;
  if (s < 86400 * 365) return `${Math.round(s / (86400 * 30))}mo ago`;
  return `${Math.round(s / (86400 * 365))}y ago`;
}

/** Full-screen chapter reader: single page, double page or long strip, with a chapter pill and side toolbar. */
export default function Reader({
  manga,
  chapterId: openedId,
  saved,
  onLeave,
}: {
  manga: SavedAnime;
  chapterId: string;
  /** Opened from Downloads: only these chapters, all on this device, and where Back goes. */
  saved?: Chapter[];
  onLeave?: () => void;
}) {
  const router = useRouter();
  // The chapter on screen. Moving between chapters happens here, without loading a new page:
  // the address bar follows along and the page list is usually fetched already.
  const [chapterId, setChapterId] = useState(openedId);
  useEffect(() => setChapterId(openedId), [openedId]);
  const onScreen = useRef(chapterId);
  onScreen.current = chapterId;
  const [opening, setOpening] = useState<string | null>(null);
  const open = (id: string, scrolled = false) => {
    setOpening(null);
    setChapterId(id);
    // Together with the chapter: left for an effect to clear, the last one's failure also skipped the source just opened,
    // and its count of loaded pages let as many of the new one's load at once.
    setFailed(false);
    setBadImages(0);
    setDone(0);
    setSeen(0);
    setRestoreTo(0);
    const number = saved?.find((c) => c.id === id)?.number;
    window.history.replaceState(window.history.state, "", number ? `/downloads?read=${savedId("chapter", manga.id, number, id)}` : `/manga/${manga.id}/read/${id}`);
    // Already in the strip, above or below: go there.
    if (!scrolled) document.getElementById(sectionId(id))?.scrollIntoView();
  };
  const leave = () => (onLeave ? onLeave() : backToManga(router, manga.id));
  const online = useChapters(saved ? null : manga.id);
  const chapters = saved ?? online.chapters;
  const sources = online.sources;
  const source = sourceOf(chapterId);
  // The chapters on the page: the one being read and, in the long strip, those around it.
  const [sections, setSections] = useState<Section[]>([]);
  const sectionsNow = useRef(sections);
  sectionsNow.current = sections;
  const data = sections.find((s) => s.id === chapterId)?.data ?? null;
  const [failed, setFailed] = useState(false);
  const [prefs, setPrefsState] = useState<ReaderPrefs>(DEFAULT_READER_PREFS);
  const [panel, setPanel] = useState<Panel>(null);
  const [page, setPage] = useState(0);
  const [chrome, setChrome] = useState(true);
  const [progress, setProgress] = useState(0);
  const endRef = useRef<HTMLDivElement>(null);
  // The next chapter whose first pages were asked for ahead of time.
  const prefetched = useRef<string | null>(null);
  const marked = useRef(new Set<string>());

  // Layout is kept for manga (a page at a time until you pick another layout). Manhwa / manhua (long vertical
  // pages) always open as a long strip, whatever was saved: a layout picked while reading one lasts only until
  // the next chapter, which opens as a strip again.
  const kind = ["KR", "CN", "TW"].includes(manga.countryOfOrigin ?? "") ? "webtoon" : "manga";
  useEffect(() => {
    const p = getReaderPrefs();
    setPrefsState({ ...p, mode: kind === "webtoon" ? "vertical" : (p.modes?.manga ?? "single") });
  }, [kind, chapterId]);
  useEffect(() => setProgress(readTo(getLists()[manga.id])), [manga.id, chapterId]);
  const setPrefs = (p: Partial<ReaderPrefs>) => {
    const next = { ...prefs, ...p };
    if (p.mode) next.modes = { ...prefs.modes, [kind]: p.mode };
    setPrefsState(next);
    saveReaderPrefs(next);
  };

  // Where you were in this chapter, saved for this tab (see savePlace below), to go back to.
  // `of`: the page list a place belongs to, when that list isn't on screen yet.
  const restore = useRef<{ i: number; f: number; of?: string[] } | null>(null);
  const [restoreTo, setRestoreTo] = useState(0);

  // Page images for this chapter.
  useEffect(() => {
    let live = true;
    setPage(0);
    // Scrolled into from the chapter beside it: its pages are here already.
    if (sectionsNow.current.some((s) => s.id === chapterId)) return void (restore.current = null);
    setFailed(false);
    marked.current.delete(chapterId);
    prefetched.current = null;
    // Reading it again keeps a download that was about to be deleted.
    void savedChapter(chapterId).then((r) => r && markFinished(r.id, false));
    window.scrollTo(0, 0);
    const place = readPlace(chapterId);
    restore.current = place;
    setRestoreTo(place?.i ?? 0);
    fetchPages(chapterId)
      .then((d) => {
        if (!live) return;
        if (place?.n && place.n !== d.pages.length) {
          // Saved while the pages were in pieces and whole now, or the other way round.
          place.i = Math.floor((place.i * d.pages.length) / place.n);
          place.page = Math.floor((place.page * d.pages.length) / place.n);
          setRestoreTo(place.i);
        }
        setSections([{ id: chapterId, data: d }]);
        if (place?.page) setPage(Math.min(place.page, Math.max(0, d.pages.length - 1)));
        void d.later?.then((j) => {
          if (!live || j.pages.length === d.pages.length) return;
          const here = restore.current ?? topOfStrip(stripRef.current);
          if (here && (here.i || here.f)) restore.current = { ...placeAfterJoin(d.pages, j.pages, here.i, here.f), of: j.pages };
          setSections((all) => all.map((s) => (s.id === chapterId ? { ...s, data: j } : s)));
          setPage((p) => placeAfterJoin(d.pages, j.pages, p, 0).i);
        });
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [chapterId]);

  // Where this chapter sits in the list. A chapter opened from "Latest updates" may be
  // another group's upload of the same number, so match by number too. A chapter picked
  // from one source's list that the merged list doesn't use moves within that source.
  const own = sources?.[source];
  const list = !chapters?.some((c) => c.id === chapterId) && own?.some((c) => c.id === chapterId) ? own : (chapters ?? []);
  const knownNumber = data?.number || numberInId(chapterId);
  const indexOf = (id: string, number: string | null) => {
    const i = list.findIndex((c) => c.id === id);
    return i < 0 && number ? list.findIndex((c) => c.number === number) : i;
  };
  const index = indexOf(chapterId, knownNumber);
  const current = index >= 0 ? list[index] : null;
  const number = current?.number ?? knownNumber ?? "?";
  const prev = index > 0 ? list[index - 1] : null;
  const next = index >= 0 && index < list.length - 1 ? list[index + 1] : null;
  // Chapter to chapter replaces the history entry, so Back leaves the reader instead of
  // stepping through every chapter read.
  const go = (c: { id: string } | null) => c && open(c.id);
  // The end-of-chapter button turns into a progress bar while the next chapter's page list loads
  // (usually fetched already, so it's instant), instead of dropping you on a blank spinner.
  const goNext = (to = next) => {
    if (!to || opening) return;
    const from = chapterId;
    setOpening(to.id);
    void Promise.race([fetchPages(to.id).catch(() => {}), new Promise((r) => setTimeout(r, 6000))]).then(
      () => onScreen.current === from && open(to.id),
    );
  };

  // Time to the first page on screen, kept per source so a switch goes to the fastest one.
  const [shown, setShown] = useState(false);
  // Page images that failed to load before any showed (the page list loaded, the images didn't).
  const [badImages, setBadImages] = useState(0);
  const onImageError = () => !shown && setBadImages((n) => n + 1);
  const started = useRef(0);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    // One you scrolled into has pictures on screen already.
    setShown(!!stripRef.current?.querySelector(".is-loaded"));
    setBadImages(0);
    started.current = Date.now();
    setNote(switchNote);
    switchNote = null;
  }, [chapterId]);
  const onPageShown = () => {
    if (shown) return;
    setShown(true);
    // Coming from this device says nothing about how fast the source is.
    if (!onDevice) recordSourceSpeed(source, Date.now() - started.current);
  };

  // Failed (no page list, or its images won't load), or still nothing on screen after SLOW_MS:
  // open this chapter number from the fastest other source that has it (if one is left to try).
  const numberForSwitch = current?.number ?? knownNumber;
  const broken = failed || badImages >= 2;
  useEffect(() => {
    if (shown || !sources || !numberForSwitch || !getPrefs().mangaAutoSwitch) return;
    const t = setTimeout(
      () => {
        gaveUp.add(chapterId);
        recordSourceSpeed(source, SLOW_MS * 2);
        const alt = alternatives(sources, numberForSwitch, gaveUp)[0];
        if (!alt) return;
        switchNote = `${sourceName(source)} was ${broken ? "unavailable" : "slow"}, so this chapter opened from ${sourceName(sourceOf(alt.id))}.`;
        open(alt.id);
      },
      broken ? 0 : Math.max(0, SLOW_MS - (Date.now() - started.current)),
    );
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, broken, sources, numberForSwitch, chapterId, source]);

  const picturesOf = (d: Pages) => (prefs.saver && d.saver?.length ? d.saver : d.pages);
  const images = data ? picturesOf(data) : [];
  const onDevice = !!images[0]?.startsWith("/saved/");
  // The strip downloads pages in reading order, starting the next as each one finishes, so
  // pages are ready before you reach them (some sources take seconds per image). Proxied
  // pages come from our own server, which can take a whole chapter at once; fewer at once
  // on low-memory phones.
  const [lowEnd, setLowEnd] = useState(false);
  useEffect(() => setLowEnd(perfTier() === "low"), []);
  const proxied = onDevice || !!images[0]?.startsWith(PROXY);
  const parallel = proxied ? (lowEnd ? 4 : 24) : lowEnd ? 2 : 4;
  const [done, setDone] = useState(0);
  useEffect(() => setDone(stripRef.current?.querySelectorAll(":scope > .is-loaded").length ?? 0), [data, prefs.saver]);
  const strip = prefs.mode === "vertical";
  const step = prefs.mode === "double" ? 2 : 1;
  // Two at a time always starts on the first page of a pair, also after switching to it or when cut pages join.
  useEffect(() => {
    if (step === 2) setPage((p) => p - (p % 2));
  }, [step, data]);
  const lastPage = Math.max(0, images.length - 1);
  // A page at a time: turning past the last page shows the end-of-chapter card; turning again opens the next chapter.
  const [atEnd, setAtEnd] = useState(false);
  useEffect(() => setAtEnd(false), [page, chapterId, prefs.mode]);

  // Which page you're looking at in the strip (for the progress bar).
  const stripRef = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(0);
  useEffect(() => {
    if (!strip) return;
    // At most once a frame, and only measuring pages up to the first one below the middle of
    // the screen, so long chapters scroll smoothly on phones.
    let frame = 0;
    const measure = () => {
      frame = 0;
      const imgs = stripRef.current?.children;
      if (!imgs?.length) return;
      let i = 0;
      for (let n = 0; n < imgs.length; n++) {
        if (imgs[n].getBoundingClientRect().top >= window.innerHeight / 2) break;
        i = n;
      }
      setSeen(i);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(frame);
    };
  }, [strip, data]);
  const at = strip ? seen : page;
  // Pages allowed to download: the next few after those finished, and never fewer than a
  // few past the one on screen, so jumping ahead gets what you're looking at first.
  // Going back to a saved place loads every page up to it, so the strip has its full height.
  const hereAt = sections.findIndex((s) => s.id === chapterId);
  const limit = Math.min(images.length, Math.max(Math.max(done, seen, restoreTo + 1) + parallel, sections[hereAt]?.limit ?? 0));

  // The long strip goes on into the next chapter (added below, near the end of this one). Whichever is in the middle of
  // the screen is the one you're reading. The ones scrolled past stay where they are, so nothing jumps under your finger.
  useEffect(() => {
    if (!strip) return setSections((all) => (all.length > 1 ? all.filter((s) => s.id === chapterId) : all));
    if (sections.length < 2) return;
    let frame = 0;
    const look = () => {
      frame = 0;
      const boxes = sections.map((s) => document.getElementById(sectionId(s.id)));
      const i = boxes.findIndex((el) => el && el.getBoundingClientRect().bottom > window.innerHeight / 2);
      if (i < 0 || sections[i].id === chapterId) return;
      setSections(sections.map((s, n) => ({ ...s, height: n < i ? boxes[n]!.offsetHeight : s.height, limit: s.id === chapterId ? limit : s.limit })));
      open(sections[i].id, true);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(look);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(frame);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [strip, sections, chapterId, limit]);

  // Phones often drop a background tab to save memory (a long strip of pages is a lot of it) and
  // reload it when you come back, which would start the chapter from the top. So the page you're
  // on, and how far into it, is saved for this tab as you read and when you switch away.
  useEffect(() => {
    if (!data) return;
    const save = () => {
      if (restore.current) return; // still going back to the saved place
      const n = data.pages.length;
      if (!strip) return savePlace({ id: chapterId, i: 0, f: 0, page, n });
      const top = topOfStrip(stripRef.current);
      if (top) savePlace({ id: chapterId, ...top, page: 0, n });
    };
    let timer = 0;
    const onScroll = () => {
      clearTimeout(timer);
      timer = window.setTimeout(save, 250);
    };
    const onHide = () => document.visibilityState === "hidden" && save();
    save();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("pagehide", save);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("pagehide", save);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [data, strip, page, chapterId]);

  // Going back: keep the saved spot in view while the pages above it load and push it down,
  // until they're all in, you scroll yourself, or 20 seconds pass.
  useEffect(() => {
    if (!data) return;
    const place = restore.current;
    if (!place || (place.of && place.of !== data.pages)) return;
    if (!strip) return void (restore.current = null);
    const stop = () => (restore.current = null);
    const imgs = stripRef.current?.children;
    const target = imgs?.[Math.min(place.i, imgs.length - 1)];
    if (target) {
      const r = target.getBoundingClientRect();
      window.scrollTo(0, window.scrollY + r.top + place.f * r.height);
      if (imgs && [...imgs].slice(0, place.i + 1).every((img) => img.classList.contains("is-loaded")))
        stop();
    }
    const t = setTimeout(stop, 20_000);
    window.addEventListener("touchstart", stop, { passive: true });
    window.addEventListener("wheel", stop, { passive: true });
    window.addEventListener("keydown", stop);
    return () => {
      clearTimeout(t);
      window.removeEventListener("touchstart", stop);
      window.removeEventListener("wheel", stop);
      window.removeEventListener("keydown", stop);
    };
  }, [data, strip, done]);

  // As soon as this chapter's pages are in, fetch the page lists of the chapters either side
  // (small JSON, plus the strips to join where a source cuts its pages), so moving to them doesn't wait on the source.
  useEffect(() => {
    if (!data) return;
    for (const c of [next, prev]) if (c) fetchPages(c.id).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, next?.id, prev?.id]);

  // Near the end of a chapter, also start the next one's first images. In the strip they go right below this one.
  useEffect(() => {
    const key = next && `${strip}:${next.id}`;
    if (!data || !next || prefetched.current === key) return;
    const nearEnd = strip ? done >= images.length - 1 || seen >= images.length - 4 : page + step * 3 > lastPage;
    if (!nearEnd) return;
    prefetched.current = key;
    fetchPages(next.id)
      .then((d) => (strip && d.later) || d)
      .then((d) => {
        if (strip) return setSections((all) => (all[all.length - 1]?.id === chapterId && d.pages.length ? [...all, { id: next.id, data: d }] : all));
        for (const src of picturesOf(d).slice(0, 6)) {
          const img = new Image();
          img.referrerPolicy = "no-referrer";
          img.src = src;
        }
      })
      .catch(() => {});
  }, [data, next, strip, done, seen, page, step, lastPage, images.length, prefs.saver]);

  // A chapter counts as read only when you really read it: you've used the page (a key, wheel, tap or
  // drag since it opened, so restoring a tab or a lagging load can't do it), most of its pages are
  // there, and you're at the end. In page mode that means most pages were on screen for a moment, so
  // jumping to the last page doesn't count either.
  const acted = useRef(false);
  useEffect(() => {
    acted.current = false;
    const mark = () => (acted.current = true);
    const evs = ["keydown", "wheel", "touchstart", "pointerdown"] as const;
    for (const e of evs) window.addEventListener(e, mark, { passive: true, once: true });
    return () => evs.forEach((e) => window.removeEventListener(e, mark));
  }, [chapterId]);
  const viewed = useRef(new Set<number>());
  useEffect(() => void viewed.current.clear(), [chapterId, data]);
  const enough = (n: number, have: number) => n > 0 && have >= Math.min(n, Math.max(2, Math.ceil(n / 2)));
  const markRead = () => {
    if (marked.current.has(chapterId) || number === "?" || !acted.current) return;
    marked.current.add(chapterId);
    markChapterRead({ ...manga, chapters: manga.chapters }, parseFloat(number));
    // "Delete when finished" counts from here.
    void savedChapter(chapterId).then((r) => r && markFinished(r.id));
  };
  useEffect(() => {
    if (!strip || !data || !endRef.current) return;
    const atBottom = () => enough(images.length, done) && acted.current;
    const io = new IntersectionObserver((e) => e[0]?.isIntersecting && atBottom() && markRead(), { rootMargin: "200px" });
    io.observe(endRef.current);
    // Backup for browsers that skip the observer: near the bottom counts too.
    const onScroll = () => window.innerHeight + window.scrollY >= document.body.scrollHeight - 400 && atBottom() && markRead();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      io.disconnect();
      window.removeEventListener("scroll", onScroll);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [strip, data, number, done]);
  useEffect(() => {
    if (strip || !images.length) return;
    // Pages count once they've stayed on screen half a second.
    const t = setTimeout(() => {
      for (let i = page; i < page + step && i <= lastPage; i++) viewed.current.add(i);
      if (page + step > lastPage && enough(images.length, viewed.current.size)) markRead();
    }, 500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [strip, page, images.length]);

  const turn = (dir: 1 | -1) => {
    if (atEnd) return dir > 0 ? goNext() : setAtEnd(false);
    if (dir > 0) page + step <= lastPage ? setPage(page + step) : setAtEnd(true);
    else if (page > 0) setPage(Math.max(0, page - step)); // the first page doesn't go back a chapter: Previous does that
  };
  const jumpTo = (i: number) => {
    if (strip) return stripRef.current?.children[i]?.scrollIntoView({ behavior: "smooth", block: "start" });
    setAtEnd(false);
    setPage(prefs.mode === "double" ? i - (i % 2) : i);
  };

  // The progress bar is a scrubber: press it, slide along it to pick a page (a "Page n" bubble
  // follows), let go to jump there. A thin line per page is far too small to hit on a phone,
  // so the whole strip beside the line counts.
  const [scrub, setScrub] = useState<number | null>(null);
  const scrubIndex = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const across = prefs.progressBar === "top" || prefs.progressBar === "bottom";
    const f = across ? (e.clientX - r.left) / r.width : (e.clientY - r.top) / r.height;
    return Math.min(images.length - 1, Math.max(0, Math.floor(f * images.length)));
  };
  // A mouse pointing at the bar (not pressed) shows which page is under it.
  const [peek, setPeek] = useState<number | null>(null);
  const pointed = scrub ?? peek;
  // After a jump the bar fades away; pointing at it, tapping where it was, the controls
  // coming back, or moving it in Settings shows it again.
  const [barFaded, setBarFaded] = useState(false);
  useEffect(() => void (chrome && setBarFaded(false)), [chrome, prefs.progressBar]);
  const scrubStart = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    // On a touch screen, the first tap on a faded bar only brings it back.
    if (barFaded && e.pointerType !== "mouse") return setBarFaded(false);
    e.currentTarget.setPointerCapture(e.pointerId);
    setScrub(scrubIndex(e));
  };
  const scrubMove = (e: React.PointerEvent<HTMLDivElement>) =>
    scrub !== null ? setScrub(scrubIndex(e)) : e.pointerType === "mouse" && setPeek(scrubIndex(e));
  const scrubEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (scrub === null) return;
    jumpTo(scrubIndex(e));
    setScrub(null);
    setPeek(null);
    setBarFaded(true);
  };

  // Keyboard: ← → pages (or chapters in the strip), ↑ ↓ / Space scroll the strip, Esc closes panels.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "SELECT" || t.tagName === "TEXTAREA")) return;
      if (e.key === "Escape") return setPanel(null);
      if (e.key === "ArrowRight" || e.key === "d") return strip ? go(next) : turn(1);
      if (e.key === "ArrowLeft" || e.key === "a") return strip ? go(prev) : turn(-1);
      if (e.key === "f") return fullscreen();
      if (e.key === "c") return setPanel((p) => (p === "chapters" ? null : "chapters"));
      if (e.key === "s") return setPanel((p) => (p === "settings" ? null : "settings"));
      if (e.key === "+" || e.key === "=") return setPrefs({ zoom: Math.min(ZOOM_MAX, prefs.zoom + ZOOM_STEP) });
      if (e.key === "-") return setPrefs({ zoom: Math.max(ZOOM_MIN, prefs.zoom - ZOOM_STEP) });
      if (e.key === "0") return setPrefs({ zoom: 100 });
      if (strip && (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === " ")) {
        e.preventDefault();
        const dir = e.key === "ArrowUp" || (e.key === " " && e.shiftKey) ? -1 : 1;
        window.scrollBy({ top: (dir * window.innerHeight * prefs.scrollAmount) / 100, behavior: prefs.keyScroll === "smooth" ? "smooth" : "auto" });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // Hide the controls while scrolling down, show them again on scroll up.
  useEffect(() => {
    let last = window.scrollY;
    const onScroll = () => {
      const y = window.scrollY;
      if (Math.abs(y - last) > 30) {
        setChrome(y < last || y < 80);
        last = y;
      }
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Fullscreen isn't available on iPhone, so the button only shows where it works.
  const [canFullscreen, setCanFullscreen] = useState(false);
  useEffect(() => setCanFullscreen(!!document.fullscreenEnabled), []);
  function fullscreen() {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.().catch(() => {});
  }

  // Single / double page on phones: swipe left for the next page, right for the previous one.
  const touch = useRef<{ x: number; y: number } | null>(null);
  // The same on a computer: drag a page sideways with the mouse (reader setting "Swipe with the mouse").
  const mouse = useRef<{ x: number; y: number } | null>(null);
  const dragged = useRef(false);
  /** A sideways swipe turns the page; on the end card, forward does nothing (its Next chapter button is the way on). True if it was a swipe. */
  const swipeBy = (dx: number, dy: number) => {
    if (Math.abs(dx) <= 50 || Math.abs(dx) <= Math.abs(dy) * 1.5) return false;
    if (!(dx < 0 && atEnd)) turn(dx < 0 ? 1 : -1);
    return true;
  };

  // Double-tap anywhere on the pages shows (or hides) the top bar, chapter pill and toolbar.
  // On a single / double page a tap on the left or right side turns it and one in the middle
  // shows or hides the controls; on touch screens either waits a moment in case a second tap follows.
  const tapStart = useRef<{ x: number; y: number; t: number } | null>(null);
  const lastTap = useRef<{ x: number; y: number; t: number } | null>(null);
  const lastTouchEnd = useRef(0);
  const pendingTurn = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (pendingTurn.current && clearTimeout(pendingTurn.current)), []);
  const onPagesTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0];
    tapStart.current = e.touches.length === 1 ? { x: t.clientX, y: t.clientY, t: Date.now() } : null;
  };
  const onPagesTouchEnd = (e: React.TouchEvent) => {
    lastTouchEnd.current = Date.now();
    const start = tapStart.current;
    tapStart.current = null;
    // Taps on the end-of-chapter buttons, or the one that closes an open panel, aren't for the controls.
    if (panel || (e.target as HTMLElement).closest("button, a")) return;
    const t = e.changedTouches[0];
    // Only quick taps that stay put count; swipes, scrolls and pinches don't.
    if (!start || e.touches.length || Math.hypot(t.clientX - start.x, t.clientY - start.y) > 15 || Date.now() - start.t > 300) return;
    const prev = lastTap.current;
    const tap = { x: t.clientX, y: t.clientY, t: Date.now() };
    if (prev && tap.t - prev.t < DOUBLE_TAP_MS && Math.hypot(tap.x - prev.x, tap.y - prev.y) < DOUBLE_TAP_PX) {
      e.preventDefault(); // no click (or zoom) from the second tap
      if (pendingTurn.current) clearTimeout(pendingTurn.current);
      pendingTurn.current = null;
      lastTap.current = null;
      setChrome((c) => !c);
    } else {
      lastTap.current = tap;
      // The long strip has no page sides to tap, so a single tap shows or hides the controls.
      if (strip) tapTurn(0);
    }
  };
  const tapTurn = (dir: 1 | -1 | 0) => {
    const act = () => (dir ? turn(dir) : setChrome((c) => !c));
    if (Date.now() - lastTouchEnd.current > 600) return act(); // mouse: right away
    if (pendingTurn.current) clearTimeout(pendingTurn.current);
    pendingTurn.current = setTimeout(() => {
      pendingTurn.current = null;
      act();
    }, DOUBLE_TAP_MS);
  };

  const toggle = (p: Panel) => setPanel(panel === p ? null : p);
  const classes = [
    "reader",
    `reader--${prefs.mode}`,
    // Side by side, manga goes from right to left; manhwa and manhua don't.
    prefs.mode === "double" && kind === "manga" ? "reader--rtl" : "",
    prefs.fitWidth ? "fit-w" : "",
    prefs.fitHeight ? "fit-h" : "",
    "stretch", // small pages always scale up to fill the screen (no black bars around a low-resolution page)
    prefs.fitWidth && prefs.limitWidth ? "limit-w" : "",
    prefs.fitHeight && prefs.limitHeight ? "limit-h" : "",
    prefs.grayscale ? "gray" : "",
    prefs.zoom !== 100 ? "zoomed" : "",
    chrome ? "" : "is-hidden",
  ].join(" ");

  // Below the long strip, or in place of the pages after the last one.
  const endCard = ({ id, data }: Section, following = false) => {
    const i = indexOf(id, data.number || numberInId(id));
    const number = list[i]?.number ?? (data.number || numberInId(id) || "?");
    const prev = i > 0 ? list[i - 1] : null;
    const next = i >= 0 ? list[i + 1] : null;
    return (
      <section className="reader__end" ref={id === chapterId ? endRef : undefined} aria-label="End of chapter">
        <p className="reader__endmark">End of chapter {number}</p>
        {data.group ? <p className="reader__credit">Scanlated by {data.group}</p> : null}
        {next ? (
          <button type="button" className={`reader__next ${opening ? "is-opening" : ""}`} onClick={() => goNext(next)} aria-busy={!!opening}>
            <span className="reader__nexttext">
              <span>
                {[opening ? "Opening…" : saved ? "Next chapter, saved on this device" : "Next chapter", next.title && `Ch. ${next.number}`, ago(next.publishedAt)].filter(Boolean).join(" · ")}
              </span>
              <strong>{next.title ?? `Chapter ${next.number}`}</strong>
            </span>
            <span className="reader__nextgo">
              <Icon name="next" size={20} />
            </span>
          </button>
        ) : (
          <div className="reader__caught">
            <span className="reader__caughticon">
              <Icon name="check" size={18} />
            </span>
            <span className="reader__nexttext">
              <strong>{saved ? "That was the last one you saved" : chapters ? "You’re caught up" : "No next chapter yet"}</strong>
              <span>
                {saved ? "Download more from the manga’s page" : chapters ? `Chapter ${number} is the newest one on Mayoi` : "The chapter list is still loading"}
              </span>
            </span>
            <Link href={saved ? "/downloads" : `/manga/${manga.id}`} className="reader__caughtbtn" onClick={(e) => (e.preventDefault(), leave())}>
              {saved ? "Downloads" : "Manga page"}
            </Link>
          </div>
        )}
        <div className="reader__endlinks">
          {prev ? (
            <button type="button" onClick={() => go(prev)}>
              <Icon name="prev" size={16} /> Previous: Ch. {prev.number}
            </button>
          ) : null}
          <button type="button" onClick={(e) => (e.stopPropagation(), setPanel("chapters"))}>
            <Icon name="list" size={16} /> All chapters
          </button>
        </div>
        {following ? <p className="reader__keep">or just keep scrolling</p> : null}
      </section>
    );
  };

  return (
    <div className={classes} style={{ "--page-gap": `${prefs.margin}px`, "--zoom": prefs.zoom / 100 } as React.CSSProperties}>
      <header className="reader__top">
        <Link
          href={saved ? "/downloads" : `/manga/${manga.id}`}
          className="reader__back"
          aria-label={saved ? "Back to downloads" : "Back to manga"}
          onClick={(e) => (e.preventDefault(), leave())}
        >
          <Icon name="prev" size={18} />
        </Link>
        <div className="reader__name">
          <strong>{manga.title}</strong>
          <span>
            Chapter {number}
            {current?.title ? ` · ${current.title}` : ""}
            {onDevice ? <em className="reader__source reader__source--saved">Saved</em> : <em className="reader__source">{sourceName(source)}</em>}
          </span>
        </div>
      </header>
      {note ? (
        <button className="reader__note" onClick={() => setNote(null)}>
          {note} <Icon name="close" size={12} />
        </button>
      ) : null}

      {/* A tap beside an open panel closes it by its own X, so it slides out. */}
      <main className="reader__pages" onClick={() => document.querySelector<HTMLButtonElement>(".rpanel__close")?.click()} onTouchStart={onPagesTouchStart} onTouchEnd={onPagesTouchEnd}>
        {failed ? (
          <div className="reader__msg">
            <p>Couldn&apos;t load this chapter.</p>
            <Link href={saved ? "/downloads" : `/manga/${manga.id}`} className="btn">
              Back to {saved ? "downloads" : "chapters"}
            </Link>
          </div>
        ) : !data ? (
          <div className="reader__msg">
            <span className="spinner" />
          </div>
        ) : strip ? (
          sections.map((s, n) => {
            const here = s.id === chapterId;
            const pages = picturesOf(s.data);
            const load = here ? limit : n < hereAt ? pages.length : (s.limit ?? AHEAD);
            return n < hereAt - 1 ? (
              <section key={s.id} id={sectionId(s.id)} className="reader__chapter" style={{ height: s.height }} />
            ) : (
              <section key={s.id} id={sectionId(s.id)} className="reader__chapter" style={{ minHeight: s.height }}>
                <div className="reader__strip" ref={here ? stripRef : undefined}>
                  {pages.map((src, i) => (
                    <PageImage
                      key={src}
                      src={i < load ? src : undefined}
                      strip={s.data.strips?.[src]}
                      alt={`Page ${i + 1}`}
                      decoding="async"
                      onShown={(page) => {
                        page.classList.add("is-loaded");
                        if (here) (setDone((n) => n + 1), onPageShown());
                      }}
                      onError={(e) => fallBackToDirect(e.currentTarget, src) || (here && (setDone((n) => n + 1), onImageError()))}
                    />
                  ))}
                </div>
                {endCard(s, n < sections.length - 1)}
              </section>
            );
          })
        ) : (
          <div
            className="reader__page"
            onClick={(e) => {
              if (dragged.current) return (dragged.current = false); // the click that ends a mouse drag
              if ((e.target as HTMLElement).closest("button, a")) return; // the end card's own buttons
              // Thirds of the screen (not of the page, which may be narrow): back, controls, forward.
              const x = e.clientX / window.innerWidth;
              if (atEnd && x > 0.7) return; // the end card's Next chapter button is the way on, not a tap on the side
              tapTurn(x < 0.3 ? -1 : x > 0.7 ? 1 : 0);
            }}
            onTouchStart={(e) => (touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY })}
            onTouchEnd={(e) => {
              const start = touch.current;
              touch.current = null;
              if (!start || e.touches.length) return;
              if (swipeBy(e.changedTouches[0].clientX - start.x, e.changedTouches[0].clientY - start.y)) e.preventDefault(); // don't also count it as a tap
            }}
            onPointerDown={(e) => {
              if (e.pointerType === "touch" || e.button !== 0 || !prefs.mouseSwipe || (e.target as HTMLElement).closest("button, a")) return;
              mouse.current = { x: e.clientX, y: e.clientY };
              dragged.current = false;
            }}
            onPointerUp={(e) => {
              const start = mouse.current;
              mouse.current = null;
              if (start && swipeBy(e.clientX - start.x, e.clientY - start.y)) dragged.current = true;
            }}
            onPointerCancel={() => (mouse.current = null)}
          >
            {atEnd ? endCard({ id: chapterId, data }) : null}
            {(atEnd ? [] : images.slice(page, page + step)).map((src) => (
              <PageImage
                key={src}
                src={src}
                strip={data.strips?.[src]}
                alt={`Page ${page + 1}`}
                onShown={(el, img) => {
                  // Webtoon-style pages (far taller than wide) fill the width and scroll,
                  // instead of shrinking to a sliver to fit the screen height.
                  el.classList.toggle("is-tall", img.naturalHeight > img.naturalWidth * 2.5);
                  onPageShown();
                }}
                // A single page failing twice over (both on screen in double mode) counts as broken.
                onError={(e) => fallBackToDirect(e.currentTarget, src) || (onImageError(), step === 1 && onImageError())}
              />
            ))}
            {/* Preload the next few pages. */}
            {images.slice(page + step, page + step + 3).map((src) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={`pre-${src}`} src={src} alt="" referrerPolicy="no-referrer" className="reader__preload" />
            ))}
          </div>
        )}
      </main>

      {/* Darken the pages (under the controls) */}
      {prefs.dim > 0 ? <div className="reader__dim" style={{ opacity: prefs.dim / 100 }} /> : null}

      {/* Zoom, bottom right (also + / − / 0 on the keyboard and in Settings). */}
      <div className="reader__zoom">
        <button onClick={() => setPrefs({ zoom: Math.max(ZOOM_MIN, prefs.zoom - ZOOM_STEP) })} disabled={prefs.zoom <= ZOOM_MIN} aria-label="Zoom out">
          <Icon name="minus" size={14} />
        </button>
        <button className="reader__zoomval" onClick={() => setPrefs({ zoom: 100 })} title="Reset zoom" aria-label="Reset zoom">
          {(prefs.zoom / 100).toFixed(1)}×
        </button>
        <button onClick={() => setPrefs({ zoom: Math.min(ZOOM_MAX, prefs.zoom + ZOOM_STEP) })} disabled={prefs.zoom >= ZOOM_MAX} aria-label="Zoom in">
          <Icon name="plus" size={14} />
        </button>
      </div>

      {/* Page progress: one segment per page, click to jump */}
      {prefs.progressBar !== "none" && images.length > 1 ? (
        <div
          className={`reader__progress reader__progress--${prefs.progressBar} ${scrub !== null ? "is-open" : ""} ${barFaded && scrub === null ? "is-faded" : ""} ${images.length > 60 ? "is-dense" : ""}`}
          onPointerEnter={(e) => e.pointerType === "mouse" && setBarFaded(false)}
          onPointerLeave={() => setPeek(null)}
          onPointerDown={scrubStart}
          onPointerMove={scrubMove}
          onPointerUp={scrubEnd}
          onPointerCancel={() => setScrub(null)}
        >
          <div className="reader__rail">
            {images.map((_, i) => {
              const current = i >= at && i <= at + (strip ? 0 : step - 1);
              return (
                <button
                  key={i}
                  className={`${i <= at + (strip ? 0 : step - 1) ? "is-done" : ""} ${current ? "is-current" : ""} ${i === pointed ? "is-target" : ""}`}
                  // Pointer presses go through the scrubber; this is for the keyboard (Enter / Space).
                  onClick={(e) => e.detail === 0 && jumpTo(i)}
                  aria-label={`Page ${i + 1}`}
                  aria-current={current ? "page" : undefined}
                />
              );
            })}
          </div>
          {pointed !== null ? (
            <span className="reader__scrub" style={{ "--at": `${((pointed + 0.5) / images.length) * 100}%` } as React.CSSProperties}>
              Page {pointed + 1}
              <em>/ {images.length}</em>
            </span>
          ) : null}
        </div>
      ) : null}

      {/* Chapter pill */}
      <div className="reader__pill">
        <button disabled={!prev} onClick={() => go(prev)} aria-label="Previous chapter">
          <Icon name="prev" size={16} />
        </button>
        <button className="reader__pillmid" onClick={() => toggle("chapters")}>
          Ch. {number}
          {list.length ? ` / ${list[list.length - 1].number}` : ""}
          {!strip && images.length ? <em> · {page + 1}/{images.length}</em> : null}
        </button>
        <button disabled={!next} onClick={() => go(next)} aria-label="Next chapter">
          <Icon name="next" size={16} />
        </button>
      </div>

      {/* Phones: one bar along the bottom instead of the pill and toolbar. Its top edge fills as you read. */}
      <nav
        className="reader__dock"
        aria-label="Chapter"
        style={{ "--read": images.length ? (Math.min(at + step, images.length) / images.length).toFixed(3) : 0 } as React.CSSProperties}
      >
        <button className="reader__dockbtn" disabled={!prev} onClick={() => go(prev)} aria-label="Previous chapter">
          <Icon name="prev" size={20} />
        </button>
        <button className={`reader__dockmid ${panel === "chapters" ? "is-active" : ""}`} onClick={() => toggle("chapters")} aria-label="Chapters">
          <strong>
            Chapter {number}
            {list.length ? <em> / {list[list.length - 1].number}</em> : null}
          </strong>
          <span>{images.length ? `Page ${Math.min(at + 1, images.length)} of ${images.length}` : data || failed ? " " : "Loading pages…"}</span>
        </button>
        <button className="reader__dockbtn" disabled={!next} onClick={() => go(next)} aria-label="Next chapter">
          <Icon name="next" size={20} />
        </button>
        <button
          className={`reader__dockbtn reader__dockset ${panel === "settings" ? "is-active" : ""}`}
          onClick={() => toggle("settings")}
          aria-label="Reader settings"
        >
          <Icon name="gear" size={20} />
        </button>
      </nav>

      {/* Side toolbar */}
      <nav className="reader__tools">
        <Link href="/manga" title="Manga home" aria-label="Manga home">
          <Icon name="home" size={18} />
        </Link>
        <Link href={`/manga/${manga.id}`} title="Manga info" aria-label="Manga info">
          <Icon name="book" size={18} />
        </Link>
        <button title="Chapters (C)" aria-label="Chapters" className={panel === "chapters" ? "is-active" : ""} onClick={() => toggle("chapters")}>
          <Icon name="list" size={18} />
        </button>
        <button title="Settings (S)" aria-label="Reader settings" className={panel === "settings" ? "is-active" : ""} onClick={() => toggle("settings")}>
          <Icon name="gear" size={18} />
        </button>
        <button
          title={`Layout: ${prefs.mode === "vertical" ? "Long strip" : prefs.mode === "double" ? "Double" : "Single"}`}
          aria-label="Change layout"
          onClick={() => setPrefs({ mode: prefs.mode === "single" ? "double" : prefs.mode === "double" ? "vertical" : "single" })}
        >
          <Icon name={prefs.mode === "vertical" ? "strip" : prefs.mode} size={18} />
        </button>
        {canFullscreen ? (
          <button title="Fullscreen (F)" aria-label="Fullscreen" onClick={fullscreen}>
            <Icon name="expand" size={18} />
          </button>
        ) : null}
        <button title="Help" aria-label="Help" className={panel === "help" ? "is-active" : ""} onClick={() => toggle("help")}>
          <Icon name="help" size={18} />
        </button>
      </nav>

      {panel === "chapters" ? (
        <ChapterPanel
          mangaId={manga.id}
          chapters={list}
          currentId={current?.id ?? null}
          progress={progress}
          onPick={open}
          onClose={() => setPanel(null)}
        />
      ) : null}
      {panel === "settings" ? (
        <SettingsPanel
          prefs={prefs}
          setPrefs={setPrefs}
          onClose={() => setPanel(null)}
          number={number}
          // The ones that have this chapter first, each part A to Z.
          // Saved chapters only come from this device.
          choices={(saved ? [] : ACTIVE_SOURCES).map((s) => ({
            id: s.id,
            name: s.name,
            chapter: sources?.[s.id]?.find((c) => parseFloat(c.number) === parseFloat(number)) ?? null,
          })).sort((a, b) => +!!b.chapter - +!!a.chapter || a.name.localeCompare(b.name))}
          currentId={chapterId}
          onPickSource={(c) => {
            setPanel(null);
            open(c.id);
          }}
        />
      ) : null}
      {panel === "help" ? <HelpPanel onClose={() => setPanel(null)} /> : null}
    </div>
  );
}

/** One of the reader's panels: beside the toolbar, and on phones a sheet from the bottom. */
function PanelBox({ name, head, onClose, children }: { name: Exclude<Panel, null>; head: React.ReactNode; onClose: () => void; children: React.ReactNode }) {
  const { sheet, grab, dismiss } = useSheet<HTMLElement>(onClose);
  return (
    <aside ref={sheet} className={`rpanel rpanel--${name}`}>
      <div {...grab}>
        <div className="sheet-handle">
          <span />
        </div>
        <div className="rpanel__head">
          {head}
          <button className="rpanel__close" onClick={dismiss} aria-label="Close">
            <Icon name="close" size={16} />
          </button>
        </div>
      </div>
      {children}
    </aside>
  );
}

/** Chapter list: search, sort by chapter or date, pages of 50 with numbers. */
function ChapterPanel({
  mangaId,
  chapters,
  currentId,
  progress,
  onPick,
  onClose,
}: {
  mangaId: MediaId;
  chapters: Chapter[];
  currentId: string | null;
  progress: number;
  onPick: (id: string) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<"desc" | "asc" | "date">("desc");
  const seg = useGlide<HTMLDivElement>(sort === "date");
  const shown = useMemo(() => {
    let list = sortChapters(chapters, sort);
    const term = q.trim().toLowerCase();
    if (term) list = list.filter((c) => c.number.startsWith(term) || c.title?.toLowerCase().includes(term));
    return list;
  }, [chapters, sort, q]);
  const pages = Math.max(1, Math.ceil(shown.length / CHAPTERS_PER_PAGE));

  // Open on the page with the chapter you're reading; picking another sort starts from the top.
  const [page, setPage] = useState(0);
  const resorted = useRef(false);
  const pickSort = (s: typeof sort) => {
    resorted.current = true;
    setSort(s);
  };
  useEffect(() => {
    const i = shown.findIndex((c) => c.id === currentId);
    setPage(!q && !resorted.current && i > 0 ? Math.floor(i / CHAPTERS_PER_PAGE) : 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sort, q]);
  const cur = Math.min(page, pages - 1);
  const visible = shown.slice(cur * CHAPTERS_PER_PAGE, (cur + 1) * CHAPTERS_PER_PAGE);
  const numbered = visible.some((c) => c.title); // as in the manga page's list

  // Page numbers around the current one, like « ‹ 9 10 11 12 13 › ».
  const nums = Array.from({ length: pages }, (_, i) => i).filter((i) => Math.abs(i - cur) <= 2 || (cur < 2 && i < 5) || (cur > pages - 3 && i >= pages - 5));

  return (
    <PanelBox name="chapters" onClose={onClose} head={<strong>Chapters</strong>}>
      <div className="rpanel__tools">
        <label className="rpanel__search">
          <Icon name="search" size={16} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Number or title" autoFocus />
        </label>
        <div className="rpanel__seg glide" ref={seg}>
          <button className={sort !== "date" ? "is-active" : ""} onClick={() => pickSort(sort === "desc" ? "asc" : "desc")}>
            Chapter {sort === "asc" ? "↑" : "↓"}
          </button>
          <button className={sort === "date" ? "is-active" : ""} onClick={() => pickSort("date")}>
            Date
          </button>
        </div>
      </div>
      <div className="rpanel__list">
        {visible.length === 0 ? <p className="muted rpanel__empty">No chapter matches</p> : null}
        {visible.map((c) => {
          const active = c.id === currentId;
          const read = parseFloat(c.number) <= progress;
          return (
            <Link
              key={c.id}
              href={`/manga/${mangaId}/read/${c.id}`}
              replace
              className={`rchap ${active ? "is-active" : ""}`}
              onClick={(e) => {
                // A plain click opens it in this reader; a middle or modified click still gets a new tab.
                if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                e.preventDefault();
                onPick(c.id);
                onClose();
              }}
              ref={active ? (el) => el?.scrollIntoView({ block: "center" }) : undefined}
            >
              {numbered ? <span className="rchap__num">{c.number}</span> : null}
              <span className={`rchap__title ${c.title ? "" : "is-plain"}`}>{c.title ?? `Chapter ${c.number}`}</span>
              {read ? (
                <span className="rchap__read" title="Read">
                  <Icon name="check" size={12} />
                </span>
              ) : null}
              <span className="rchap__when">{ago(c.publishedAt)}</span>
            </Link>
          );
        })}
      </div>
      {pages > 1 ? (
        <div className="rpanel__pages">
          <button disabled={cur === 0} onClick={() => setPage(0)} aria-label="First page">
            «
          </button>
          <button disabled={cur === 0} onClick={() => setPage(cur - 1)} aria-label="Previous page">
            ‹
          </button>
          {nums.map((i) => (
            <button key={i} className={i === cur ? "is-active" : ""} onClick={() => setPage(i)}>
              {i + 1}
            </button>
          ))}
          <button disabled={cur >= pages - 1} onClick={() => setPage(cur + 1)} aria-label="Next page">
            ›
          </button>
          <button disabled={cur >= pages - 1} onClick={() => setPage(pages - 1)} aria-label="Last page">
            »
          </button>
        </div>
      ) : null}
    </PanelBox>
  );
}

function Stepper({ value, onChange, min, max, step, unit, reset }: {
  value: number;
  onChange: (v: number) => void;
  min: number;
  max: number;
  step: number;
  unit: string;
  reset: number;
}) {
  return (
    <div className="rstep">
      <div className="rstep__box">
        <button onClick={() => onChange(Math.max(min, value - step))} disabled={value <= min} aria-label="Less">
          <Icon name="minus" size={14} />
        </button>
        <span>
          {value}
          {unit}
        </span>
        <button onClick={() => onChange(Math.min(max, value + step))} disabled={value >= max} aria-label="More">
          <Icon name="plus" size={14} />
        </button>
      </div>
      <button className="rstep__reset" onClick={() => onChange(reset)} disabled={value === reset}>
        Reset
      </button>
    </div>
  );
}

function Check({ checked, disabled, onChange, children }: { checked: boolean; disabled?: boolean; onChange: (v: boolean) => void; children: React.ReactNode }) {
  return (
    <label className={`rcheck ${disabled ? "is-disabled" : ""}`}>
      <span>{children}</span>
      <span className="switch">
        <input type="checkbox" checked={checked && !disabled} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
        <span />
      </span>
    </label>
  );
}

/** One source's upload of the chapter being read (null: that source doesn't have this number). */
type SourceChoice = { id: string; name: string; chapter: Chapter | null };

/** Reader settings: layout, image, and which source this chapter is read from. */
function SettingsPanel({
  prefs,
  setPrefs,
  onClose,
  number,
  choices,
  currentId,
  onPickSource,
}: {
  prefs: ReaderPrefs;
  setPrefs: (p: Partial<ReaderPrefs>) => void;
  onClose: () => void;
  number: string;
  choices: SourceChoice[];
  currentId: string;
  onPickSource: (c: Chapter) => void;
}) {
  const [tab, setTab] = useState<"layout" | "image" | "sources">("layout");
  const tabs = useGlide<HTMLDivElement>(tab);
  const d = DEFAULT_READER_PREFS;
  return (
    <PanelBox
      name="settings"
      onClose={onClose}
      head={
        <div className="rpanel__tabs glide" ref={tabs}>
          <button className={tab === "layout" ? "is-active" : ""} onClick={() => setTab("layout")}>
            Layout
          </button>
          <button className={tab === "image" ? "is-active" : ""} onClick={() => setTab("image")}>
            Image
          </button>
          {choices.length ? (
            <button className={tab === "sources" ? "is-active" : ""} onClick={() => setTab("sources")}>
              Sources
            </button>
          ) : null}
        </div>
      }
    >
      {tab === "sources" ? (
        <div className="rpanel__body">
          <h4>Read chapter {number} from</h4>
          <div className="rsources">
            {choices.map((s) => {
              const active = s.chapter?.id === currentId;
              return (
                <button
                  key={s.id}
                  className={`rsource ${active ? "is-active" : ""}`}
                  disabled={!s.chapter || active}
                  onClick={() => s.chapter && onPickSource(s.chapter)}
                >
                  <span className="rsource__name">{s.name}</span>
                  <span className="rsource__meta">
                    {active
                      ? "Reading now"
                      : !s.chapter
                        ? "Doesn't have this chapter"
                        : [s.chapter.group, s.chapter.pages ? `${s.chapter.pages} pages` : null].filter(Boolean).join(" · ") || "Available"}
                  </span>
                  {active ? <Icon name="check" size={16} /> : null}
                </button>
              );
            })}
          </div>
        </div>
      ) : tab === "layout" ? (
        <div className="rpanel__body">
          <h4>Layout</h4>
          <div className="rtiles">
            {(
              [
                ["single", "Single", "single"],
                ["double", "Double", "double"],
                ["vertical", "Long strip", "strip"],
              ] as const
            ).map(([mode, label, icon]) => (
              <button key={mode} className={prefs.mode === mode ? "is-active" : ""} onClick={() => setPrefs({ mode })}>
                <Icon name={icon} size={20} />
                {label}
              </button>
            ))}
          </div>

          <h4>Margin</h4>
          <Stepper value={prefs.margin} onChange={(margin) => setPrefs({ margin })} min={0} max={60} step={5} unit="px" reset={d.margin} />

          {/* Keyboard only: touch screens don't show these. */}
          <div className="rpanel__keys">
            <h4>Keyboard scrolling</h4>
            <div className="rtiles rtiles--two">
              <button className={prefs.keyScroll === "fast" ? "is-active" : ""} onClick={() => setPrefs({ keyScroll: "fast" })}>
                Scroll fast
              </button>
              <button className={prefs.keyScroll === "smooth" ? "is-active" : ""} onClick={() => setPrefs({ keyScroll: "smooth" })}>
                Scroll smooth
              </button>
            </div>

            <h4>Scroll amount</h4>
            <Stepper
              value={prefs.scrollAmount}
              onChange={(scrollAmount) => setPrefs({ scrollAmount })}
              min={10}
              max={100}
              step={10}
              unit="%"
              reset={d.scrollAmount}
            />
          </div>

          <div className="rpanel__bar">
            <h4>Progress bar</h4>
            <div className="rtiles rtiles--five">
              {(["left", "top", "right", "bottom", "none"] as const).map((pos) => (
                <button
                  key={pos}
                  className={prefs.progressBar === pos ? "is-active" : ""}
                  onClick={() => setPrefs({ progressBar: pos })}
                  title={pos === "none" ? "Hidden" : `${pos[0].toUpperCase()}${pos.slice(1)}`}
                  aria-label={pos === "none" ? "No progress bar" : `Progress bar on the ${pos}`}
                >
                  {pos === "none" ? <Icon name="close" size={16} /> : <span className={`rbar rbar--${pos}`} />}
                </button>
              ))}
            </div>
          </div>
          <Check checked={prefs.mouseSwipe} onChange={(mouseSwipe) => setPrefs({ mouseSwipe })}>
            Swipe pages with the mouse
          </Check>
          <p className="muted rpanel__note rpanel__tip">
            Tap the left or right side of a page (or swipe, or drag with the mouse) to turn it. On the long strip, tap anywhere to show or hide the controls.
          </p>
        </div>
      ) : (
        <div className="rpanel__body">
          <h4>Image sizing</h4>
          <Check checked={prefs.fitWidth} onChange={(fitWidth) => setPrefs({ fitWidth })}>
            Fit width
          </Check>
          <Check checked={prefs.fitHeight} onChange={(fitHeight) => setPrefs({ fitHeight })}>
            Fit height
          </Check>
          <Check checked={prefs.limitWidth} disabled={!prefs.fitWidth} onChange={(limitWidth) => setPrefs({ limitWidth })}>
            Limit max width
          </Check>
          <Check checked={prefs.limitHeight} disabled={!prefs.fitHeight} onChange={(limitHeight) => setPrefs({ limitHeight })}>
            Limit max height
          </Check>

          <h4>Image coloring</h4>
          <Check checked={prefs.grayscale} onChange={(grayscale) => setPrefs({ grayscale })}>
            Grayscale
          </Check>
          <Check checked={prefs.saver} onChange={(saver) => setPrefs({ saver })}>
            Data saver (smaller images)
          </Check>

          <div className="rpanel__row">
            <h4>Dim screen</h4>
            <span className="rpanel__val">{prefs.dim}%</span>
          </div>
          <input
            className="rrange"
            type="range"
            min={0}
            max={80}
            step={5}
            value={prefs.dim}
            onChange={(e) => setPrefs({ dim: Number(e.target.value) })}
            style={{ "--fill": `${(prefs.dim / 80) * 100}%` } as React.CSSProperties}
          />

          <div className="rpanel__row">
            <h4>Zoom</h4>
            <span className="rpanel__val">
              {prefs.zoom !== 100 ? (
                <button className="rpanel__reset" onClick={() => setPrefs({ zoom: 100 })}>
                  Reset
                </button>
              ) : null}
              {prefs.zoom}%
            </span>
          </div>
          <div className="rzoom">
            <button onClick={() => setPrefs({ zoom: Math.max(ZOOM_MIN, prefs.zoom - ZOOM_STEP) })} aria-label="Zoom out" disabled={prefs.zoom <= ZOOM_MIN}>
              <Icon name="minus" size={14} />
            </button>
            <input
              className="rrange"
              type="range"
              min={ZOOM_MIN}
              max={ZOOM_MAX}
              step={ZOOM_STEP}
              value={prefs.zoom}
              onChange={(e) => setPrefs({ zoom: Number(e.target.value) })}
              aria-label="Zoom"
              style={{ "--fill": `${((prefs.zoom - ZOOM_MIN) / (ZOOM_MAX - ZOOM_MIN)) * 100}%` } as React.CSSProperties}
            />
            <button onClick={() => setPrefs({ zoom: Math.min(ZOOM_MAX, prefs.zoom + ZOOM_STEP) })} aria-label="Zoom in" disabled={prefs.zoom >= ZOOM_MAX}>
              <Icon name="plus" size={14} />
            </button>
          </div>
        </div>
      )}
    </PanelBox>
  );
}

function HelpPanel({ onClose }: { onClose: () => void }) {
  const keys: [string, string][] = [
    ["← / A", "Previous page (or chapter in long strip)"],
    ["→ / D", "Next page (or chapter in long strip)"],
    ["↑ ↓ / Space", "Scroll the long strip"],
    ["C", "Chapter list"],
    ["S", "Settings"],
    ["F", "Fullscreen"],
    ["+ / −", "Zoom in / out"],
    ["0", "Reset zoom"],
    ["Esc", "Close this panel"],
  ];
  return (
    <PanelBox name="help" onClose={onClose} head={<strong>Shortcuts</strong>}>
      <div className="rpanel__body">
        {keys.map(([k, what]) => (
          <div key={k} className="rkey">
            <kbd>{k}</kbd>
            <span>{what}</span>
          </div>
        ))}
        <p className="muted rpanel__note">
          On phones, tap the left or right side of a page (or swipe) to turn it. Tap the middle (anywhere on the long strip) to show or hide the controls.
        </p>
      </div>
    </PanelBox>
  );
}
