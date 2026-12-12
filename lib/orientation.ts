"use client";

// Going fullscreen on a phone turns the screen to landscape, even with auto-rotate off (Android Chrome allows the lock
// only while fullscreen). iOS has no orientation lock, so there the video's own player or the user's rotation applies.

type Lockable = ScreenOrientation & { lock?: (o: string) => Promise<void> };

/** Landscape while a video is fullscreen, free again when it ends. Anything fullscreen that is the whole page (the manga reader) is left as it is. */
export function followFullscreenOrientation(): () => void {
  if (typeof document === "undefined") return () => {};
  const o = screen.orientation as Lockable | undefined;
  if (!o?.lock) return () => {};
  const sync = () => {
    const el = document.fullscreenElement;
    if (el && el !== document.documentElement) o.lock!("landscape").catch(() => {});
    else if (!el) o.unlock?.();
  };
  document.addEventListener("fullscreenchange", sync);
  return () => document.removeEventListener("fullscreenchange", sync);
}
