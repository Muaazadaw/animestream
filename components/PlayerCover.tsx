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
  const update = () => set(bufferProgress(video));
  const poll = setInterval(() => (video.isConnected ? update() : clearInterval(poll)), 300);
  video.addEventListener("progress", update);
  video.addEventListener("loadeddata", update);
  video.addEventListener("canplay", () => {
    clearInterval(poll);
    set(100);
    onReady();
  });
}

/** Where the cover's fill starts once the stream is found (the loading screen before it fills up to here). */
export const COVER_START = 35;

/**
 * Cover fill for a video that's buffering: from COVER_START to 100 as the seconds buffered
 * ahead of the playhead approach a few seconds' worth (about what a smooth start needs).
 */
export function bufferProgress(video: HTMLVideoElement): number {
  const t = video.currentTime;
  let ahead = 0;
  for (let i = 0; i < video.buffered.length; i++) {
    if (video.buffered.start(i) <= t + 0.5 && video.buffered.end(i) > t) ahead = video.buffered.end(i) - t;
  }
  return COVER_START + (100 - COVER_START) * Math.min(1, ahead / 6);
}
