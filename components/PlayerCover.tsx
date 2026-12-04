"use client";

import { Icon } from "./Menu";

/** The show's art for the player's cover: its wide backdrop and English title logo. */
export type CoverArt = { image: string | null; logo: string | null; title: string };

/**
 * Spoiler-safe cover over a player that hasn't started: the show's backdrop, dimmed, with a play
 * button, instead of the episode's own still (which can give the episode away). The title logo
 * belongs to the loading screen before it and is gone once the episode is ready. The episode
 * waits for a click; the cover goes once the video starts playing.
 */
export default function PlayerCover({ art, onPlay }: { art: CoverArt; onPlay: () => void }) {
  return (
    <button
      type="button"
      className="pcover"
      onClick={onPlay}
      aria-label={`Play ${art.title}`}
      style={art.image ? { backgroundImage: `url(${art.image})` } : undefined}
    >
      <span className="pcover__play" aria-hidden>
        <Icon name="play" size={26} />
      </span>
    </button>
  );
}
