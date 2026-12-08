"use client";

import LogoFill from "./LogoFill";
import { Icon } from "./Menu";

/** The show's art for the player's cover: its wide backdrop and English title logo. */
export type CoverArt = { image: string | null; logo: string | null; title: string };

/**
 * Spoiler-safe cover over a player that hasn't started: the show's backdrop, dimmed, instead of
 * the episode's own still (which can give the episode away). It doubles as the loading screen:
 * while the episode buffers behind it, the title logo fills with colour from left to right; once
 * enough is buffered to play straight away, a play button. It stays until frames are actually
 * playing, so a click never lands on a black loading player.
 */
export default function PlayerCover({
  art,
  ready,
  progress,
  onPlay,
}: {
  art: CoverArt;
  /** Buffered enough to start playing at once (and not already starting). */
  ready: boolean;
  /** Loading progress, 0–100, for the logo fill. */
  progress: number;
  onPlay: () => void;
}) {
  return (
    <button
      type="button"
      className={`pcover ${ready ? "is-ready" : "is-loading"}`}
      onClick={ready ? onPlay : undefined}
      aria-label={ready ? `Play ${art.title}` : `Loading ${art.title}`}
      aria-busy={!ready}
      style={art.image ? { backgroundImage: `url(${art.image})` } : undefined}
    >
      {ready ? (
        <span className="pcover__play" aria-hidden>
          <Icon name="play" size={26} />
        </span>
      ) : (
        <LogoFill logo={art.logo} title={art.title} progress={progress} />
      )}
    </button>
  );
}

/**
 * Keeps `set` updated with the cover fill until the video can play. Streaming (HLS) video doesn't
 * fire "progress" events reliably, so the buffer is also checked a few times a second.
 */
export function trackBuffering(video: HTMLVideoElement, set: (fill: number) => void, onReady: () => void) {
  let done = false;
  let playableAt = 0;
  const finish = () => {
    if (done) return;
    done = true;
    clearInterval(poll);
    set(100);
    onReady();
  };
  const update = () => {
    if (done) return;
    set(bufferProgress(video));
    if (video.readyState < 3) return;
    playableAt ||= Date.now();
    // 100% means the episode is loaded: a good stretch is buffered (or all of a short clip), so
    // pressing play never waits. On a slow connection the wait is capped, not endless.
    const left = Number.isFinite(video.duration) ? video.duration - video.currentTime : Infinity;
    if (bufferedAhead(video) >= Math.min(BUFFER_GOAL_S, left - 0.5) || Date.now() - playableAt > READY_CAP_MS) finish();
  };
  const poll = setInterval(() => (video.isConnected ? update() : clearInterval(poll)), 300);
  video.addEventListener("progress", update);
  video.addEventListener("loadeddata", update);
  video.addEventListener("canplay", update);
}

/** Where the cover's fill starts once the stream is found (the loading screen before it fills up to here). */
export const COVER_START = 40;
/** Seconds of video that must be buffered ahead for the loading logo to read 100%. */
const BUFFER_GOAL_S = 12;
/** A playable-but-slow stream is offered anyway after this long. */
const READY_CAP_MS = 20_000;

/** Seconds buffered ahead of the playhead. */
function bufferedAhead(video: HTMLVideoElement): number {
  const t = video.currentTime;
  let ahead = 0;
  for (let i = 0; i < video.buffered.length; i++) {
    if (video.buffered.start(i) <= t + 0.5 && video.buffered.end(i) > t) ahead = video.buffered.end(i) - t;
  }
  return ahead;
}

/**
 * Cover fill for a video that's buffering: from COVER_START to just under 100 as the buffer ahead
 * of the playhead fills; 100 is only reached when trackBuffering says the episode is ready.
 */
export function bufferProgress(video: HTMLVideoElement): number {
  return COVER_START + (99 - COVER_START) * Math.min(1, bufferedAhead(video) / BUFFER_GOAL_S);
}
