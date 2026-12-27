"use client";

import { useEffect, useRef, useState } from "react";
import { brightnessKey } from "@/lib/brightness";
import { previewTrack } from "@/lib/preview-track";
import type { Stream } from "@/lib/sources/types";
import PlayerCover, { COVER_START, type CoverArt } from "./PlayerCover";

// strm.cx's player in an iframe, two ways: a catalogue page (`src`, the Sun server), or its
// blank player page handed any server's stream (`stream`, the strm.cx player choice) as a
// "session": video address, subtitles, intro / outro and where to start. It talks to the page
// over a MessageChannel ("strmcx/v1"): it reports ready, time, ended, next and error, and takes
// commands such as seek and play. That keeps Mayoi's progress saving, resume, auto-next and
// server switching working. Mayoi's own cover sits over it until frames are playing (the logo
// filling while it loads, then Mayoi's play button), so strm.cx's idle screen and big play button
// never show; after that the controls are strm.cx's.

const PROTOCOL = "strmcx/v1";
const ORIGIN = "https://strm.cx";
/** Progress is saved at most this often while playing (and on pause / end). */
const SAVE_EVERY_MS = 5000;
/** The player with nothing loaded, waiting for a session. */
const BLANK = `${ORIGIN}/?embed=1`;

type Props = {
  /** A strm.cx catalogue player URL. */
  src?: string;
  /** Or a stream from any server, for strm.cx's blank player. */
  stream?: Stream;
  title?: string;
  poster?: string;
  /** The show's art for the cover over the player. */
  cover: CoverArt;
  startAt?: number;
  autoStart?: boolean;
  autoSkip?: boolean;
  hasNext: boolean;
  autoplayNext: boolean;
  onNext: () => void;
  onProgress: (time: number, duration: number) => void;
};

/** strm.cx reads addresses relative to itself, so Mayoi's own links (/api/hls…) need the site in front. */
const absolute = (u: string) => new URL(u, window.location.href).href;

/** The "set-session" payload strm.cx's player takes: one video, its subtitles and skip times. */
function sessionFor(stream: Stream, p: Props, plain = false) {
  const source = stream.sources[0];
  const subs = source.hardSub ? [] : (stream.subtitles ?? []);
  const sheets = stream.thumbnails;
  const thumbnails = sheets && previewTrack({ ...sheets, urls: sheets.urls.map(absolute) });
  return {
    id: `mayoi-${Date.now().toString(36)}`,
    revision: 0,
    status: "ready",
    source: {
      kind: "direct",
      // The highest quality only, so it starts in HD; the full stream if that failed.
      url: absolute((!plain && source.best) || source.url),
      type: source.type === "mp4" ? "video/mp4" : "application/x-mpegurl",
      initialTime: p.startAt && p.startAt > 5 ? p.startAt : 0,
    },
    media: {
      title: (p.title ?? "Episode").slice(0, 500),
      ...(p.poster ? { poster: absolute(p.poster) } : {}),
      // Timeline preview pictures, when the server has them.
      ...(thumbnails ? { thumbnails } : {}),
    },
    tracks: subs.slice(0, 100).map((t) => ({
      src: absolute(t.url),
      label: t.label.slice(0, 250),
      language: t.lang.slice(0, 60),
      kind: "subtitles",
      default: !stream.captionsOff && !!t.default,
    })),
    segments: [
      ...(stream.intro && stream.intro.end > stream.intro.start ? [{ kind: "intro", ...stream.intro }] : []),
      ...(stream.outro && stream.outro.end > stream.outro.start ? [{ kind: "outro", ...stream.outro }] : []),
    ],
    options: {
      autoplay: !!p.autoStart,
      autoskip: !!p.autoSkip,
      nextOverlay: p.hasNext,
      layout: "default",
      aspectRatio: "16 / 9",
      hasPrevious: false,
      hasNext: p.hasNext,
      theaterMode: false,
      autoSync: false,
      trackEpisodeView: false,
      ...(stream.audioLang && /^[A-Za-z]{2,8}$/.test(stream.audioLang) ? { audioLanguage: stream.audioLang } : {}),
    },
  };
}

export default function EmbedPlayer(props: Props) {
  const { src, stream, autoStart, hasNext, autoplayNext, onNext, onProgress } = props;
  const frame = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  // Cover: the logo's fill while loading, whether play was pressed, and whether frames are playing.
  const [fill, setFill] = useState(COVER_START);
  const [asked, setAsked] = useState(false);
  const [started, setStarted] = useState(false);
  // strm.cx doesn't load the video while idle (a "play" command does nothing until its own button
  // is clicked), so pressing Mayoi's play button reloads it with autoplay on, behind the cover.
  const [go, setGo] = useState(false);
  const autoplay = !!autoStart || go;
  // Latest props for the message handler, which lives as long as the iframe.
  const latest = useRef({ props, hasNext, autoplayNext, onNext, onProgress });
  latest.current = { props, hasNext, autoplayNext, onNext, onProgress };

  const url = new URL(src ?? BLANK);
  if (src && autoplay) url.searchParams.set("autoplay", "1");
  // A new episode, server or video is a new iframe page.
  const page = src ?? `${BLANK}#${stream?.sources[0]?.url ?? ""}`;

  useEffect(() => {
    setFill(COVER_START);
    setAsked(false);
    setStarted(false);
    setGo(false);
  }, [page]);

  useEffect(() => {
    setReady(false);
    setFailed(null);
    const el = frame.current;
    if (!el) return;
    let port: MessagePort | null = null;
    let lastSave = 0;
    let plain = false;
    let time = { t: 0, d: 0 };
    const save = () => {
      if (time.d > 0) latest.current.onProgress(time.t, time.d);
      lastSave = Date.now();
    };
    const send = (command: string, payload?: unknown) => port?.postMessage({ protocol: PROTOCOL, type: "command", command, payload });
    /** Shift+Enter: jump 1:30 ahead (an opening's length), like the other players. */
    const skipAhead = () => {
      if (time.d <= 0) return;
      send("seek", { time: Math.min(time.t + 90, time.d - 0.5) });
    };
    const toggleFullscreen = () => {
      const req = document.fullscreenElement === el ? document.exitFullscreen() : el.requestFullscreen?.();
      req?.catch(() => {});
    };

    const connect = () => {
      port?.close();
      const channel = new MessageChannel();
      port = channel.port1;
      port.onmessage = ({ data }) => {
        if (data?.protocol !== PROTOCOL || data.type !== "event") return;
        const p = data.payload ?? {};
        switch (data.event) {
          case "strmcx-ready": {
            setReady(true);
            setFill(100);
            // A session already starts at its initialTime.
            const at = latest.current.props.startAt;
            if (src && at && at > 5) send("seek", { time: at });
            if (autoplay) send("play");
            break;
          }
          // The video has loaded: with autoplay on, make sure it starts (the browser may have held
          // back its own autoplay).
          case "strmcx-duration-change":
            if (autoplay) send("play");
            break;
          case "strmcx-time-update":
            if (typeof p.currentTime === "number" && typeof p.duration === "number") {
              if (p.currentTime > 0) setStarted(true);
              time = { t: p.currentTime, d: p.duration };
              if (Date.now() - lastSave > SAVE_EVERY_MS) save();
            }
            break;
          case "strmcx-state-change":
            if (p.state === "playing") setStarted(true);
            if (p.state === "paused") save();
            break;
          case "strmcx-ended":
            save();
            if (latest.current.autoplayNext && latest.current.hasNext) latest.current.onNext();
            break;
          case "strmcx-next-request":
            if (latest.current.hasNext) latest.current.onNext();
            break;
          case "strmcx-error": {
            // The highest-quality-only link failed: try the full stream once before giving up.
            const st = latest.current.props.stream;
            if (!src && !plain && st?.sources[0]?.best) {
              plain = true;
              send("set-session", { session: sessionFor(st, { ...latest.current.props, autoStart: autoplay }, true) });
              break;
            }
            setFailed(typeof p.description === "string" ? p.description : "This episode couldn't be loaded.");
            break;
          }
          case "strmcx-fullscreen-request":
            toggleFullscreen();
            break;
          case "strmcx-keydown":
            if (typeof p.id !== "number") break;
            // A key pressed inside strm.cx's frame: it asks whether the page wants it.
            const skip = p.key === "Enter" && p.shiftKey === true;
            if (skip) skipAhead();
            send("resolve-keydown", { id: p.id, consumed: skip || (typeof p.key === "string" && brightnessKey({ key: p.key, shiftKey: p.shiftKey === true })) });
            break;
        }
      };
      el.contentWindow?.postMessage({ protocol: PROTOCOL, type: "connect" }, ORIGIN, [channel.port2]);
      const s = latest.current.props.stream;
      if (!src && s?.sources[0]) send("set-session", { session: sessionFor(s, { ...latest.current.props, autoStart: autoplay }) });
    };
    const onFullscreen = () => send("set-external-fullscreen", { active: document.fullscreenElement === el });

    // The same key pressed on Mayoi's own page (outside the frame).
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "Enter" && e.shiftKey) {
        e.preventDefault();
        skipAhead();
      }
    };
    el.addEventListener("load", connect);
    document.addEventListener("fullscreenchange", onFullscreen);
    document.addEventListener("keydown", onKey);
    return () => {
      save();
      el.removeEventListener("load", connect);
      document.removeEventListener("fullscreenchange", onFullscreen);
      document.removeEventListener("keydown", onKey);
      port?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, autoplay]);

  // The logo fills towards the end while the player gets ready (it gives no buffer progress).
  useEffect(() => {
    if (ready) return;
    const t = setInterval(() => setFill((f) => f + (92 - f) * 0.08), 250);
    return () => clearInterval(t);
  }, [ready, page]);

  // Play was pressed but the embedded player didn't start (a browser refusing to play without a
  // click inside it): lift the cover so its own controls can be used.
  useEffect(() => {
    if (!(asked || (autoplay && ready)) || started) return;
    const t = setTimeout(() => setStarted(true), 12_000);
    return () => clearTimeout(t);
  }, [asked, started, autoplay, ready]);

  const play = () => {
    setAsked(true);
    setGo(true);
  };

  return (
    <div className="player player--embed" data-ready={ready ? "1" : undefined}>
      <div className="player__host">
        <iframe
          ref={frame}
          key={`${page}|${autoplay}`}
          src={url.href}
          title="Video player"
          allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
          allowFullScreen
          referrerPolicy="origin"
          // No popups and no navigating the page: the player opens ad windows on the first click
          // otherwise. Scripts and its own storage are all it needs to play.
          sandbox="allow-scripts allow-same-origin allow-presentation"
        />
      </div>
      {!started && !failed ? <PlayerCover art={props.cover} ready={ready && !asked && !autoplay} progress={asked ? 100 : fill} onPlay={play} /> : null}
      {failed ? <div className="player__error">{failed}</div> : null}
    </div>
  );
}
