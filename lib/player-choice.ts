"use client";

// Which video player the watch page uses. Remembered per browser.

export type PlayerKind = "plyr" | "artplayer" | "strmcx";

export const PLAYERS: { id: PlayerKind; label: string }[] = [
  { id: "plyr", label: "Plyr" },
  { id: "artplayer", label: "ArtPlayer" },
  // strm.cx's embeddable player, in an iframe, given whichever server's stream is playing.
  { id: "strmcx", label: "strm.cx" },
];

const KEY = "as:player";
export const PLAYER_EVENT = "as:player";

export function getPlayerKind(): PlayerKind {
  try {
    const saved = localStorage.getItem(KEY);
    return PLAYERS.some((p) => p.id === saved) ? (saved as PlayerKind) : "plyr";
  } catch {
    return "plyr";
  }
}

export function setPlayerKind(kind: PlayerKind) {
  try {
    localStorage.setItem(KEY, kind);
  } catch {
    /* storage unavailable */
  }
  window.dispatchEvent(new Event(PLAYER_EVENT));
}
