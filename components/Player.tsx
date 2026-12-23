"use client";

import Hls from "hls.js";
import type Plyr from "plyr";
import "plyr/dist/plyr.css";
import { useEffect, useRef, useState } from "react";
import { setUpscaleMode, startAnime4K, UPSCALE_MODES, type UpscaleMode } from "@/lib/anime4k";
import { BRIGHTNESS, setBrightness, useBrightness } from "@/lib/brightness";
import { hlsBuffers, hlsLoading, perfTier } from "@/lib/device";
import type { Stream } from "@/lib/sources/types";
import { keepAudioLanguage } from "@/lib/audio-track";
import PlayerCover, { COVER_START, trackBuffering, type CoverArt } from "./PlayerCover";
import { useSeekPreview } from "./useSeekPreview";

// Video player built on Plyr (controls, captions, settings, keyboard) with
// hls.js for adaptive streams. The <video> element is created imperatively,
// because Plyr rewraps it in its own markup that React must not touch.

type SubtitleSettings = {
  fontSize: number;
  textColor: string;
  backgroundColor: string;
  backgroundOpacity: number;
  outlineWidth: number;
  bottomOffset: number;
  delay: number;
};

type Props = {
  stream: Stream;
  poster?: string;
  /** Seconds to resume from. */
  startAt?: number;
  autoSkip: boolean;
  autoplayNext: boolean;
  /** Start playing as soon as the stream is ready. */
  autoStart?: boolean;
  hasNext: boolean;
  onNext: () => void;
  onProgress: (time: number, duration: number) => void;
  /** Anime4K upscaling mode ("off" by default). */
  upscale?: UpscaleMode;
  /** Spoiler-safe cover (show backdrop + logo) shown until the video starts; null for none. */
  cover?: CoverArt | null;
};

// Fansub look: bold white text, thick black outline, no box. fontSize is the
// size on a 900px-wide player; captions scale with the player (and fullscreen).
const DEFAULT_SUBTITLE_SETTINGS: SubtitleSettings = {
  fontSize: 28,
  textColor: "#ffffff",
  backgroundColor: "#000000",
  backgroundOpacity: 0,
  outlineWidth: 3,
  bottomOffset: 6,
  delay: 0,
};

// v2: new defaults, so settings saved with the old boxed style don't stick.
const SUBTITLE_STORAGE_KEY = "animestream:subtitle-settings:v2";

function loadSubtitleSettings(): SubtitleSettings {
  try {
    const saved = window.localStorage.getItem(SUBTITLE_STORAGE_KEY);
    return saved ? { ...DEFAULT_SUBTITLE_SETTINGS, ...JSON.parse(saved) } : DEFAULT_SUBTITLE_SETTINGS;
  } catch {
    return DEFAULT_SUBTITLE_SETTINGS;
  }
}

const UPSCALE_NOTE: Record<UpscaleMode, string> = { off: "", A: "Sharp", B: "Soft", C: "Low-res" };

/**
 * Plyr has no API for extra settings, so this adds an "Anime4K" row to its ⚙ menu
 * (styled like Quality / Speed) with its own Off / Mode A / B / C page.
 */
function addUpscaleMenu(root: HTMLElement) {
  if (perfTier() === "low") return;
  const container = root.querySelector<HTMLElement>(".plyr__menu__container");
  const home = container?.querySelector<HTMLElement>('[id$="-home"]');
  const homeMenu = home?.querySelector<HTMLElement>('[role="menu"]');
  const panes = home?.parentElement;
  if (!container || !home || !homeMenu || !panes || container.querySelector(".a4k-item")) return;

  const item = document.createElement("button");
  item.type = "button";
  item.className = "plyr__control plyr__control--forward a4k-item";
  item.setAttribute("role", "menuitem");
  item.setAttribute("aria-haspopup", "true");
  item.innerHTML = `<span>Anime4K<span class="plyr__menu__value a4k-value"></span></span>`;
  homeMenu.appendChild(item);

  const pane = document.createElement("div");
  pane.className = "a4k-pane";
  pane.hidden = true;
  pane.innerHTML =
    `<button type="button" class="plyr__control plyr__control--back"><span aria-hidden="true">Anime4K</span>` +
    `<span class="plyr__sr-only">Go back to previous menu</span></button><div role="menu"></div>`;
  const list = pane.querySelector<HTMLElement>('[role="menu"]')!;
  for (const m of UPSCALE_MODES) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "plyr__control";
    b.setAttribute("role", "menuitemradio");
    b.dataset.mode = m.id;
    b.title = m.hint;
    b.innerHTML = `<span>${m.label}<span class="plyr__menu__value">${UPSCALE_NOTE[m.id]}</span></span>`;
    list.appendChild(b);
  }
  panes.appendChild(pane);

  const show = (p: HTMLElement) => {
    for (const c of Array.from(panes.children)) (c as HTMLElement).hidden = c !== p;
  };
  item.addEventListener("click", () => show(pane));
  pane.querySelector(".plyr__control--back")!.addEventListener("click", () => show(home));
  list.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-mode]");
    if (!b) return;
    setUpscaleMode(b.dataset.mode as UpscaleMode);
    show(home);
  });
  // Plyr only knows its own pages: start from the main page whenever the menu opens.
  root.querySelector('[data-plyr="settings"]')?.addEventListener("click", () => {
    pane.hidden = true;
  });
}

/** Show the current mode next to "Anime4K" and tick it on its page. */
function syncUpscaleMenu(root: HTMLElement | null | undefined, mode: UpscaleMode) {
  if (!root) return;
  const value = root.querySelector(".a4k-value");
  if (value) value.textContent = UPSCALE_MODES.find((m) => m.id === mode)?.label ?? "Off";
  root.querySelectorAll<HTMLElement>(".a4k-pane [data-mode]").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.mode === mode)));
}

/** A "Brightness" slider at the foot of Plyr's ⚙ menu, so it can be changed in fullscreen too. */
function addBrightnessRow(root: HTMLElement) {
  const home = root.querySelector<HTMLElement>('.plyr__menu__container [id$="-home"]');
  if (!home || home.querySelector(".bright-row")) return;
  const row = document.createElement("label");
  row.className = "bright-row";
  row.innerHTML =
    `<span>Brightness<span class="bright-value"></span></span>` +
    `<input type="range" min="${BRIGHTNESS.min}" max="${BRIGHTNESS.max}" step="${BRIGHTNESS.step}">`;
  row.querySelector("input")!.addEventListener("input", (e) => setBrightness(Number((e.target as HTMLInputElement).value)));
  home.appendChild(row);
}

function syncBrightnessRow(root: HTMLElement | null | undefined, value: number) {
  const input = root?.querySelector<HTMLInputElement>(".bright-row input");
  if (!root || !input) return;
  input.value = String(value);
  // Plyr fills its sliders up to --value.
  input.style.setProperty("--value", `${((value - BRIGHTNESS.min) / (BRIGHTNESS.max - BRIGHTNESS.min)) * 100}%`);
  root.querySelector(".bright-value")!.textContent = `${value}%`;
}

function hexToRgba(hex: string, alpha: number) {
  const n = parseInt(hex.replace("#", ""), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

export default function Player({
  stream,
  poster,
  startAt,
  autoSkip,
  autoplayNext,
  autoStart = true,
  hasNext,
  onNext,
  onProgress,
  upscale = "off",
  cover = null,
}: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const plyrRef = useRef<Plyr | null>(null);
  const lastSaved = useRef(0);
  const skipped = useRef({ intro: false, outro: false });
  const appliedDelay = useRef(0);
  const [skip, setSkip] = useState<"intro" | "outro" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nextIn, setNextIn] = useState<number | null>(null);
  const [buffering, setBuffering] = useState(true);
  const [subs, setSubs] = useState<SubtitleSettings>(DEFAULT_SUBTITLE_SETTINGS);
  const [showSubs, setShowSubs] = useState(false);
  const [a4k, setA4k] = useState<{ on: boolean; error: string | null }>({ on: false, error: null });
  // The spoiler cover: whether enough is buffered to start at once, whether the viewer has asked
  // to play, and whether frames are actually playing (the cover stays until then).
  const [ready, setReady] = useState(false);
  const [fill, setFill] = useState(COVER_START);
  const [asked, setAsked] = useState(false);
  const [started, setStarted] = useState(false);
  const upscaleRef = useRef(upscale);
  upscaleRef.current = upscale;
  useEffect(() => syncUpscaleMenu(videoRef.current?.closest<HTMLElement>(".plyr"), upscale), [upscale]);
  const brightness = useBrightness();
  const brightnessRef = useRef(brightness);
  brightnessRef.current = brightness;
  useEffect(() => syncBrightnessRow(videoRef.current?.closest<HTMLElement>(".plyr"), brightness), [brightness]);

  const cb = useRef({ onProgress, onNext, autoSkip, autoplayNext, hasNext, stream });
  cb.current = { onProgress, onNext, autoSkip, autoplayNext, hasNext, stream };

  // Frame previews when hovering the seek bar.
  useSeekPreview(hostRef, stream.sources[0], ".plyr__progress", stream.audioLang);

  useEffect(() => setSubs(loadSubtitleSettings()), []);

  useEffect(() => {
    try {
      window.localStorage.setItem(SUBTITLE_STORAGE_KEY, JSON.stringify(subs));
    } catch {
      /* private browsing */
    }
  }, [subs]);

  // Build video + Plyr (+ hls.js) for each stream.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let cancelled = false;
    let hls: Hls | null = null;

    skipped.current = { intro: false, outro: false };
    lastSaved.current = 0;
    appliedDelay.current = 0;
    setSkip(null);
    setNextIn(null);
    setError(null);
    setBuffering(true);
    setReady(false);
    setFill(COVER_START);
    setAsked(false);
    setStarted(false);

    const video = document.createElement("video");
    video.setAttribute("playsinline", "");
    // Buffer behind the cover, so pressing play starts straight away.
    video.preload = "auto";
    trackBuffering(video, setFill, () => setReady(true));
    video.addEventListener("playing", () => setStarted(true));
    video.crossOrigin = "anonymous";
    if (poster) video.poster = poster;
    for (const t of stream.subtitles ?? []) {
      const track = document.createElement("track");
      track.kind = "captions";
      track.src = t.url;
      track.srclang = t.lang;
      track.label = t.label;
      if (t.default && !stream.captionsOff) track.default = true;
      video.appendChild(track);
    }
    host.appendChild(video);
    videoRef.current = video;

    const src = stream.sources[0];
    if (!src) {
      setError("No playable source for this episode.");
      return;
    }

    const resume = () => {
      // hls.js already starts there (startPosition); this is for plain files and Safari's own HLS.
      const from = startAt && startAt > 5 && (!video.duration || startAt < video.duration - 10);
      if (from && Math.abs(video.currentTime - startAt) > 3) video.currentTime = startAt;
      if (autoStart) video.play().catch(() => {});
      else setBuffering(false);
    };

    // Load Plyr's code while the stream starts downloading, not before.
    const plyrModule = import("plyr");

    void (async () => {
      // Quality menu: hls.js levels, or one option per mp4 source. 0 = Auto.
      let qualityOptions: number[] = [];
      let levelByHeight = new Map<number, number>();

      if (src.type === "hls" && Hls.isSupported()) {
        hls = new Hls({
          enableWorker: true,
          capLevelToPlayerSize: true,
          // Start on the lightest quality so the first frame comes quickly;
          // auto quality then steps up as bandwidth allows.
          startLevel: 0,
          startFragPrefetch: true,
          startPosition: startAt && startAt > 5 ? startAt : -1,
          // Less video kept in memory on phones with little RAM.
          ...hlsBuffers(),
          ...hlsLoading(),
          // Subtitles come from the provider as <track>s; ignore any the stream lists itself.
          enableWebVTT: false,
        });
        keepAudioLanguage(hls, stream.audioLang);
        let recoveries = 0;
        let retries = 0;
        let srcIndex = 0;
        await new Promise<void>((resolve) => {
          hls!.on(Hls.Events.MANIFEST_PARSED, (_e, data) => {
            levelByHeight = new Map(data.levels.map((l, i) => [l.height, i]));
            qualityOptions = [0, ...[...levelByHeight.keys()].filter(Boolean).sort((a, b) => b - a)];
            resolve();
          });
          hls!.on(Hls.Events.ERROR, (_e, data) => {
            if (!data.fatal) return;
            // A playlist that can't be read (e.g. still encrypted) won't fix itself on retry.
            const unreadable =
              data.details === Hls.ErrorDetails.MANIFEST_PARSING_ERROR ||
              data.details === Hls.ErrorDetails.LEVEL_PARSING_ERROR;
            if (data.type === Hls.ErrorTypes.NETWORK_ERROR && !unreadable && retries++ < 2) hls!.startLoad();
            else if (data.type === Hls.ErrorTypes.MEDIA_ERROR && recoveries++ < 2) hls!.recoverMediaError();
            else if (srcIndex < stream.sources.length - 1) {
              // Fall back to the stream's next server before giving up.
              srcIndex++;
              retries = 0;
              recoveries = 0;
              hls!.loadSource(stream.sources[srcIndex].url);
            } else {
              setError("This stream failed to load. Try another server.");
              hls!.destroy();
              resolve();
            }
          });
          hls!.loadSource(src.url);
          hls!.attachMedia(video);
        });
      } else if (src.type === "hls" && !video.canPlayType("application/vnd.apple.mpegurl")) {
        setError("Your browser can't play this stream.");
        return;
      } else {
        // A plain video file that can't be fetched or decoded (HLS reports its own errors above).
        video.addEventListener("error", () => !cancelled && setError("This video failed to load."), { once: true });
        video.src = src.url;
        if (src.type === "mp4" && stream.sources.length > 1) {
          qualityOptions = stream.sources.map((s, i) => parseInt(s.quality ?? "") || i + 1);
        }
      }
      const { default: PlyrCtor } = await plyrModule;
      if (cancelled) return;

      const plyr = new PlyrCtor(video, {
        // The icon sprite from this site, not Plyr's CDN: when that is blocked (ad blockers, some networks) every button is blank.
        iconUrl: "/plyr.svg",
        controls: [
          "play-large", "play", "rewind", "fast-forward", "progress", "current-time", "duration",
          "mute", "volume", "captions", "settings", "pip", "airplay", "fullscreen",
        ],
        settings: ["captions", "quality", "speed"],
        speed: { selected: 1, options: [0.5, 0.75, 1, 1.25, 1.5, 2] },
        seekTime: 10,
        keyboard: { focused: true, global: true },
        tooltips: { controls: true, seek: true },
        // Dubs start with subtitles off (still in the CC button / settings).
        captions: { active: !stream.captionsOff, update: true, language: "auto" },
        invertTime: false,
        // Fullscreen the wrapper so the skip / next-episode overlays stay visible.
        fullscreen: { enabled: true, fallback: true, iosNative: true, container: ".player--plyr" },
        i18n: { qualityLabel: { 0: "Auto" } },
        // Only with options: `quality: undefined` replaces Plyr's defaults and its menu then
        // crashes ("reading 'forced'"), which left single-file and native-HLS players blank.
        ...(qualityOptions.length
          ? {
              quality: {
                default: qualityOptions[0],
                options: qualityOptions,
                forced: true,
                onChange: (q: number) => {
                  if (hls) hls.currentLevel = q === 0 ? -1 : levelByHeight.get(q) ?? -1;
                  else {
                    const i = qualityOptions.indexOf(q);
                    const s = stream.sources[i];
                    if (s && video.src !== s.url) {
                      const t = video.currentTime;
                      video.src = s.url;
                      video.addEventListener("loadedmetadata", () => ((video.currentTime = t), video.play().catch(() => {})), { once: true });
                    }
                  }
                },
              },
            }
          : {}),
      });
      plyrRef.current = plyr;
      const root = video.closest<HTMLElement>(".plyr");
      if (root) {
        addUpscaleMenu(root);
        syncUpscaleMenu(root, upscaleRef.current);
        addBrightnessRow(root);
        syncBrightnessRow(root, brightnessRef.current);
      }

      video.addEventListener("loadedmetadata", resume, { once: true });
      if (video.readyState >= 1) resume();
    })();

    const onTime = () => {
      if (!video.duration) return;
      const time = video.currentTime;
      const s = cb.current.stream;
      const inRange = (r?: { start: number; end: number }) => !!r && time >= r.start && time < r.end - 1;
      let which: "intro" | "outro" | null = inRange(s.intro) ? "intro" : inRange(s.outro) ? "outro" : null;
      if (which && cb.current.autoSkip && !skipped.current[which]) {
        skipped.current[which] = true;
        doSkip(which);
        which = null;
      }
      setSkip(which);
      if (Math.abs(time - lastSaved.current) >= 5) {
        lastSaved.current = time;
        cb.current.onProgress(time, video.duration);
      }
    };
    const onEnded = () => {
      cb.current.onProgress(video.duration, video.duration);
      if (cb.current.autoplayNext && cb.current.hasNext) setNextIn(5);
    };
    const onPause = () => video.duration && cb.current.onProgress(video.currentTime, video.duration);
    const onWaiting = () => setBuffering(true);
    const onReady = () => setBuffering(false);
    video.addEventListener("timeupdate", onTime);
    video.addEventListener("ended", onEnded);
    video.addEventListener("pause", onPause);
    video.addEventListener("waiting", onWaiting);
    video.addEventListener("playing", onReady);
    video.addEventListener("canplay", onReady);

    return () => {
      cancelled = true;
      video.removeEventListener("timeupdate", onTime);
      video.removeEventListener("ended", onEnded);
      video.removeEventListener("pause", onPause);
      video.removeEventListener("waiting", onWaiting);
      video.removeEventListener("playing", onReady);
      video.removeEventListener("canplay", onReady);
      hls?.destroy();
      plyrRef.current?.destroy();
      plyrRef.current = null;
      video.removeAttribute("src");
      video.load();
      host.innerHTML = "";
      videoRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stream]);

  // Anime4K: draw the video through the upscaling shaders once Plyr has wrapped it.
  useEffect(() => {
    const video = videoRef.current;
    setA4k({ on: false, error: null });
    if (!video || upscale === "off") return;
    let stop: (() => void) | null = null;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const report = (error: string) => !cancelled && setA4k({ on: false, error });
    const begin = (tries = 0) => {
      if (cancelled) return;
      // Plyr is set up asynchronously; wait until it has wrapped the video.
      if (!video.parentElement?.classList.contains("plyr__video-wrapper") && tries < 40) {
        timer = setTimeout(() => begin(tries + 1), 150);
        return;
      }
      startAnime4K(video, upscale, report)
        .then((s) => (cancelled ? s() : ((stop = s), setA4k({ on: true, error: null }))))
        .catch((e: Error) => report(e.message));
    };
    begin();
    return () => {
      cancelled = true;
      clearTimeout(timer);
      stop?.();
    };
  }, [upscale, stream]);

  // Errors fade after a few seconds.
  useEffect(() => {
    if (!a4k.error) return;
    const t = setTimeout(() => setA4k((s) => ({ ...s, error: null })), 6000);
    return () => clearTimeout(t);
  }, [a4k.error]);

  // Shift subtitle cues when the delay setting changes (and once tracks load).
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const apply = () => {
      const diff = subs.delay - appliedDelay.current;
      if (!diff) return;
      for (const track of Array.from(video.textTracks)) {
        for (const cue of Array.from(track.cues ?? [])) {
          cue.startTime = Math.max(0, cue.startTime + diff);
          cue.endTime = Math.max(0, cue.endTime + diff);
        }
      }
      appliedDelay.current = subs.delay;
    };
    apply();
    const tracks = Array.from(video.querySelectorAll("track"));
    tracks.forEach((t) => t.addEventListener("load", apply));
    return () => tracks.forEach((t) => t.removeEventListener("load", apply));
  }, [subs.delay, stream]);

  useEffect(() => {
    if (nextIn === null) return;
    if (nextIn <= 0) {
      setNextIn(null);
      cb.current.onNext();
      return;
    }
    const timer = setTimeout(() => setNextIn((n) => (n === null ? null : n - 1)), 1000);
    return () => clearTimeout(timer);
  }, [nextIn]);

  // Shortcuts Plyr doesn't have: S skips intro/outro, N plays the next episode,
  // Shift+Enter jumps 1:30 ahead (an opening's length).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "Enter" && e.shiftKey) {
        const video = videoRef.current;
        if (!video) return;
        e.preventDefault();
        video.currentTime = Math.min(video.currentTime + 90, (video.duration || Infinity) - 0.5);
        return;
      }
      const k = e.key.toLowerCase();
      if (k === "s" && skip) doSkip(skip);
      if (k === "n" && cb.current.hasNext) cb.current.onNext();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  function doSkip(which: "intro" | "outro") {
    const video = videoRef.current;
    const range = which === "intro" ? cb.current.stream.intro : cb.current.stream.outro;
    if (!video || !range) return;
    video.currentTime = Math.min(range.end, video.duration - 0.5);
    setSkip(null);
  }

  const update = (p: Partial<SubtitleSettings>) => setSubs((s) => ({ ...s, ...p }));
  const subStyle = {
    "--sub-size": String(subs.fontSize),
    "--sub-color": subs.textColor,
    "--sub-bg": hexToRgba(subs.backgroundColor, subs.backgroundOpacity),
    "--sub-outline": String(subs.outlineWidth),
    "--sub-bottom": `${subs.bottomOffset}%`,
  } as React.CSSProperties;

  return (
    <div className="player-wrap">
      <div className="player player--plyr" style={subStyle}>
        <div ref={hostRef} className="player__host" />

        {skip ? (
          <button className="player__skip" onClick={() => doSkip(skip)}>
            Skip {skip}
          </button>
        ) : null}

        {nextIn !== null ? (
          <div className="player__next">
            Next episode in {nextIn}…
            <div>
              <button className="btn btn--primary btn--sm" onClick={() => (setNextIn(null), cb.current.onNext())}>
                Play now
              </button>
              <button className="btn btn--sm" onClick={() => setNextIn(null)}>
                Cancel
              </button>
            </div>
          </div>
        ) : null}

        {buffering && !error && !(cover && !started) ? <div className="spinner player__spinner player__spinner--center" /> : null}
        {cover && !started && !error ? (
          <PlayerCover
            art={cover}
            ready={ready && !asked}
            progress={fill}
            onPlay={() => {
              setAsked(true);
              void videoRef.current?.play().catch(() => setAsked(false));
            }}
          />
        ) : null}

        {a4k.on ? <span className="player__a4k" title="Anime4K upscaling is on">Anime4K {upscale}</span> : null}
        {a4k.error ? <div className="player__a4k-error">{a4k.error}</div> : null}

        {error ? <div className="player__error">{error}</div> : null}

        {stream.subtitles?.length ? (
          <button className="player__subs-btn" onClick={() => setShowSubs((s) => !s)} title="Subtitle style">
            Aa
          </button>
        ) : null}
        {showSubs ? (
          <div className="player__subs">
            <div className="player__subs-head">
              <strong>Subtitle style</strong>
              <button className="link-btn" onClick={() => setSubs(DEFAULT_SUBTITLE_SETTINGS)}>
                Reset
              </button>
              <button className="link-btn" onClick={() => setShowSubs(false)}>
                Close
              </button>
            </div>
            <label>
              Size <input type="range" min={12} max={40} value={subs.fontSize} onChange={(e) => update({ fontSize: +e.target.value })} />
            </label>
            <label>
              Text <input type="color" value={subs.textColor} onChange={(e) => update({ textColor: e.target.value })} />
            </label>
            <label>
              Background <input type="color" value={subs.backgroundColor} onChange={(e) => update({ backgroundColor: e.target.value })} />
            </label>
            <label>
              Opacity
              <input type="range" min={0} max={1} step={0.05} value={subs.backgroundOpacity} onChange={(e) => update({ backgroundOpacity: +e.target.value })} />
            </label>
            <label>
              Outline <input type="range" min={0} max={4} value={subs.outlineWidth} onChange={(e) => update({ outlineWidth: +e.target.value })} />
            </label>
            <label>
              Position <input type="range" min={0} max={40} value={subs.bottomOffset} onChange={(e) => update({ bottomOffset: +e.target.value })} />
            </label>
            <label>
              Delay {subs.delay > 0 ? "+" : ""}
              {subs.delay.toFixed(1)}s
              <input type="range" min={-10} max={10} step={0.1} value={subs.delay} onChange={(e) => update({ delay: +e.target.value })} />
            </label>
          </div>
        ) : null}
      </div>
    </div>
  );
}
