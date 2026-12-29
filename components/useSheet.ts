"use client";

import { useEffect, useRef, type PointerEvent } from "react";
import { flushSync } from "react-dom";

const matches = (query: string) => window.matchMedia(query).matches;
const isPhone = () => matches("(max-width: 760px)");
const isStill = () => matches("(prefers-reduced-motion: reduce)");
const BACK_MS = 320;

/** Let go y px below its place, moving speed px per ms (down is positive): a flick or a long pull closes it, unless it's on its way back up. */
export const pulledShut = (y: number, height: number, speed: number) => y > 0 && (speed > 0.5 || (y > height * 0.3 && speed > -0.2));

/**
 * A sheet from the bottom that follows the finger: spread `grab` on the part to pull it by (buttons in there still work),
 * and close it with `dismiss`, which slides it out first. On wide screens the same things are pop-ups: they
 * don't move and just close. `backdrop` is what dims the page; without one, `--shown` on the sheet says how much of it is
 * left (a <dialog> dims its own). `stay`, asked when it's pulled down, returns true to keep it open.
 */
export function useSheet<T extends HTMLElement = HTMLDivElement>(close: () => void, stay?: () => boolean) {
  const sheet = useRef<T>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  const drag = useRef<{ from: number; start: number; y: number; at: number; speed: number } | null>(null);
  const closing = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(closing.current), []);

  /** Moves the sheet to y px below its resting place, over ms (0 = at once). Straight to the DOM: no render per frame. */
  function place(y: number, ms: number) {
    const el = sheet.current;
    if (!el) return;
    const back = backdrop.current;
    const ease = `${isStill() ? 0 : ms}ms cubic-bezier(0.2, 0.8, 0.2, 1)`;
    const shown = String(1 - Math.max(0, y) / el.offsetHeight);
    el.style.animation = "none";
    el.style.transition = ms ? `transform ${ease}, --shown ${ease}` : "none";
    el.style.transform = `translate3d(0, ${y}px, 0)`;
    if (!back) return el.style.setProperty("--shown", shown);
    back.style.animation = "none";
    back.style.transition = ms ? `opacity ${ease}` : "none";
    back.style.opacity = shown;
  }

  /** Slides the sheet out, then closes it. A faster flick leaves faster. */
  function slideOut(speed: number) {
    if (closing.current) return;
    const end = () => {
      closing.current = undefined;
      flushSync(close);
      // Some sheets stay on the page while closed: the next time, it starts from its own place again.
      sheet.current?.removeAttribute("style");
    };
    const el = sheet.current;
    const height = el?.offsetHeight ?? 0;
    if (!el || !height || !isPhone() || isStill()) return end();
    el.style.pointerEvents = "none"; // a second tap on its way out mustn't press the button again
    const ms = speed > 0 ? Math.min(260, Math.max(140, height / speed)) : 260;
    place(height, ms);
    closing.current = setTimeout(end, ms);
  }

  const grab = {
    "data-grab": "",
    onPointerDown(e: PointerEvent<HTMLElement>) {
      if (!e.isPrimary || e.button !== 0 || closing.current || !sheet.current || !isPhone()) return;
      // Caught mid-slide, it carries on from where it is.
      const y = new DOMMatrix(getComputedStyle(sheet.current).transform).m42;
      drag.current = { from: e.clientY - y, start: e.clientY, y, at: e.timeStamp, speed: 0 };
      place(y, 0);
    },
    onPointerMove(e: PointerEvent<HTMLElement>) {
      const d = drag.current;
      if (!d || !e.isPrimary || !e.buttons) return; // no button: a mouse let go outside, and came back
      // Only once it really moves: a tap stays with the button under it.
      if (Math.abs(e.clientY - d.start) > 4 && !e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.setPointerCapture(e.pointerId);
      const raw = e.clientY - d.from;
      const y = raw < 0 ? -28 * (1 - Math.exp(raw / 90)) : raw; // pulled up, it only stretches a little
      const dt = e.timeStamp - d.at;
      if (dt > 0) d.speed = 0.7 * ((y - d.y) / dt) + 0.3 * d.speed;
      d.y = y;
      d.at = e.timeStamp;
      place(y, 0);
    },
    onPointerUp(e: PointerEvent<HTMLElement>) {
      const d = drag.current;
      if (!d || !e.isPrimary) return;
      drag.current = null;
      const speed = e.timeStamp - d.at > 80 ? 0 : d.speed; // held still before letting go
      if (pulledShut(d.y, sheet.current?.offsetHeight ?? 0, speed) && !stay?.()) slideOut(speed);
      else place(0, BACK_MS);
    },
    onPointerCancel() {
      if (!drag.current) return;
      drag.current = null;
      place(0, BACK_MS);
    },
  };

  return { sheet, backdrop, grab, dismiss: () => slideOut(0) };
}
