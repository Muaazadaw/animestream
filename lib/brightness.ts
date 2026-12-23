"use client";

import { useEffect, useState } from "react";

// Picture brightness, one setting for every player. Kept per device (a dim phone and a bright
// monitor want different values) and applied by CSS to the video itself, so it also reaches
// strm.cx's frame, whose own controls can't be added to.

const KEY = "as:brightness";
const BRIGHTNESS_EVENT = "as:brightness";
export const BRIGHTNESS = { min: 30, max: 170, step: 5, normal: 100 };

export function getBrightness(): number {
  try {
    const v = Number(localStorage.getItem(KEY) ?? BRIGHTNESS.normal);
    return v >= BRIGHTNESS.min && v <= BRIGHTNESS.max ? v : BRIGHTNESS.normal;
  } catch {
    return BRIGHTNESS.normal;
  }
}

/** At 100% the filter is off altogether: a filter costs the GPU work on every frame. */
function apply(value: number) {
  const el = document.documentElement;
  if (value === BRIGHTNESS.normal) delete el.dataset.bright;
  else el.dataset.bright = "";
  el.style.setProperty("--bright", String(value / 100));
}

export function setBrightness(value: number) {
  const v = Math.min(BRIGHTNESS.max, Math.max(BRIGHTNESS.min, Math.round(value)));
  try {
    localStorage.setItem(KEY, String(v));
  } catch {
    /* storage unavailable: it still applies until the page is closed */
  }
  apply(v);
  window.dispatchEvent(new CustomEvent(BRIGHTNESS_EVENT, { detail: v }));
}

/** The current brightness, kept in step wherever it's changed; applies the saved one when the page opens. */
export function useBrightness(): number {
  const [value, setValue] = useState(BRIGHTNESS.normal);
  useEffect(() => {
    const saved = getBrightness();
    apply(saved);
    setValue(saved);
    const sync = (e: Event) => setValue((e as CustomEvent<number>).detail);
    window.addEventListener(BRIGHTNESS_EVENT, sync);
    return () => window.removeEventListener(BRIGHTNESS_EVENT, sync);
  }, []);
  return value;
}

/** Shift+↑ / Shift+↓, which also works in fullscreen. Returns whether the key was one of them. */
export function brightnessKey(e: { key: string; shiftKey: boolean }): boolean {
  if (!e.shiftKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return false;
  setBrightness(getBrightness() + (e.key === "ArrowUp" ? 10 : -10));
  return true;
}
