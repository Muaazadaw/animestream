"use client";

import { useEffect, useRef, useState } from "react";

// A server whose player is its own page in an iframe (strm.cx). It talks to the page over a
// MessageChannel ("strmcx/v1"): it reports ready, time, ended, next and error, and takes
// commands such as seek. That keeps Mayoi's progress saving, resume, auto-next and server
// switching working, though the controls, subtitles and cover are the embedded player's own.

const PROTOCOL = "strmcx/v1";
const ORIGIN = "https://strm.cx";
/** Progress is saved at most this often while playing (and on pause / end). */
const SAVE_EVERY_MS = 5000;

type Props = {
  src: string;
  startAt?: number;
  autoStart?: boolean;
  hasNext: boolean;
  autoplayNext: boolean;
  onNext: () => void;
  onProgress: (time: number, duration: number) => void;
};

export default function EmbedPlayer({ src, startAt, autoStart, hasNext, autoplayNext, onNext, onProgress }: Props) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  // Latest props for the message handler, which lives as long as the iframe.
  const latest = useRef({ startAt, hasNext, autoplayNext, onNext, onProgress });
  latest.current = { startAt, hasNext, autoplayNext, onNext, onProgress };

  const url = new URL(src);
  if (autoStart) url.searchParams.set("autoplay", "1");

  useEffect(() => {
    setReady(false);
    setFailed(null);
    const el = frame.current;
    if (!el) return;
    let port: MessagePort | null = null;
    let lastSave = 0;
    let time = { t: 0, d: 0 };
    const save = () => {
      if (time.d > 0) latest.current.onProgress(time.t, time.d);
      lastSave = Date.now();
    };
    const send = (command: string, payload?: unknown) => port?.postMessage({ protocol: PROTOCOL, type: "command", command, payload });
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
            const at = latest.current.startAt;
            if (at && at > 5) send("seek", { time: at });
            break;
          }
          case "strmcx-time-update":
            if (typeof p.currentTime === "number" && typeof p.duration === "number") {
              time = { t: p.currentTime, d: p.duration };
              if (Date.now() - lastSave > SAVE_EVERY_MS) save();
            }
            break;
          case "strmcx-state-change":
            if (p.state === "paused") save();
            break;
          case "strmcx-ended":
            save();
            if (latest.current.autoplayNext && latest.current.hasNext) latest.current.onNext();
            break;
          case "strmcx-next-request":
            if (latest.current.hasNext) latest.current.onNext();
            break;
          case "strmcx-error":
            setFailed(typeof p.description === "string" ? p.description : "This episode couldn't be loaded.");
            break;
          case "strmcx-fullscreen-request":
            toggleFullscreen();
            break;
          case "strmcx-keydown":
            if (typeof p.id === "number") send("resolve-keydown", { id: p.id, consumed: false });
            break;
        }
      };
      el.contentWindow?.postMessage({ protocol: PROTOCOL, type: "connect" }, ORIGIN, [channel.port2]);
    };
    const onFullscreen = () => send("set-external-fullscreen", { active: document.fullscreenElement === el });

    el.addEventListener("load", connect);
    document.addEventListener("fullscreenchange", onFullscreen);
    return () => {
      save();
      el.removeEventListener("load", connect);
      document.removeEventListener("fullscreenchange", onFullscreen);
      port?.close();
    };
    // A new episode or server is a new iframe page.
  }, [src]);

  return (
    <div className="player player--embed" data-ready={ready ? "1" : undefined}>
      <div className="player__host">
        <iframe
          ref={frame}
          key={src}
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
      {failed ? <div className="player__error">{failed}</div> : null}
    </div>
  );
}
