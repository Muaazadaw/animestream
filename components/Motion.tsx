"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";

// Small interaction pieces used across the site. Each one is CSS-driven (transform / opacity on one
// element, no animation library) and skips itself for reduced motion, so pages don't get heavier.

const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Tap pill glide: put the returned ref and the `glide` class on a segmented control, and its
 * highlight slides from the old option to the one picked instead of jumping. `active` is whatever
 * changes when another option is picked.
 */
export function useGlide<T extends HTMLElement>(active: unknown) {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const place = () => {
      const on = el.querySelector<HTMLElement>(":scope > .is-active, :scope > .is-on");
      el.style.setProperty("--glide-x", `${on?.offsetLeft ?? 0}px`);
      el.style.setProperty("--glide-y", `${on?.offsetTop ?? 0}px`);
      el.style.setProperty("--glide-w", `${on?.offsetWidth ?? 0}px`);
      el.style.setProperty("--glide-h", `${on?.offsetHeight ?? 0}px`);
    };
    place();
    // The first placement doesn't slide in from the corner.
    const raf = requestAnimationFrame(() => (el.dataset.glide = "on"));
    const ro = new ResizeObserver(place);
    ro.observe(el);
    return () => (cancelAnimationFrame(raf), ro.disconnect());
  }, [active]);
  return ref;
}

/**
 * Magnetic button: the wrapped control leans toward the pointer while it's near (mouse only).
 * The wrapper reaches a little past the button so the pull starts just before you touch it.
 */
export function Magnetic({ children, pull = 0.28 }: { children: React.ReactNode; pull?: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || !matchMedia("(hover: hover) and (pointer: fine)").matches || reducedMotion()) return;
    let frame = 0;
    const move = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      // A wide button would otherwise travel far at its ends; the lean stays within a few pixels.
      const x = Math.max(-6, Math.min(6, (e.clientX - r.left - r.width / 2) * pull));
      const y = Math.max(-4, Math.min(4, (e.clientY - r.top - r.height / 2) * pull));
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        el.dataset.pull = "";
        el.style.setProperty("--mx", `${x.toFixed(1)}px`);
        el.style.setProperty("--my", `${y.toFixed(1)}px`);
      });
    };
    const leave = () => {
      cancelAnimationFrame(frame);
      delete el.dataset.pull;
      el.style.removeProperty("--mx");
      el.style.removeProperty("--my");
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerleave", leave);
    return () => {
      leave();
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerleave", leave);
    };
  }, [pull]);
  return (
    <span className="magnetic" ref={ref}>
      {children}
    </span>
  );
}

/**
 * Hold to confirm, for actions that can't be undone: the button fills while held and acts when
 * full. Letting go early empties it; a quick tap says to hold. Space / Enter held works too.
 */
export function HoldButton({
  onConfirm,
  className = "",
  hint = "Hold to confirm",
  ms = 900,
  disabled,
  children,
}: {
  onConfirm: () => void;
  className?: string;
  hint?: string;
  ms?: number;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  const [holding, setHolding] = useState(false);
  const [hinting, setHinting] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const hintTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const began = useRef(0);
  useEffect(() => () => (clearTimeout(timer.current), clearTimeout(hintTimer.current)), []);

  const start = () => {
    if (disabled) return;
    clearTimeout(timer.current);
    began.current = Date.now();
    setHolding(true);
    timer.current = setTimeout(() => {
      setHolding(false);
      setHinting(false);
      onConfirm();
    }, ms);
  };
  const stop = () => {
    if (!holding) return;
    clearTimeout(timer.current);
    setHolding(false);
    if (Date.now() - began.current < ms * 0.6) {
      setHinting(true);
      clearTimeout(hintTimer.current);
      hintTimer.current = setTimeout(() => setHinting(false), 1800);
    }
  };

  return (
    <button
      type="button"
      className={`hold ${holding ? "is-holding" : ""} ${className}`}
      style={{ "--hold": `${ms}ms` } as React.CSSProperties}
      disabled={disabled}
      title={hint}
      aria-description={hint}
      onPointerDown={(e) => e.button === 0 && start()}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if ((e.key === " " || e.key === "Enter") && !e.repeat) {
          e.preventDefault();
          start();
        }
      }}
      onKeyUp={(e) => (e.key === " " || e.key === "Enter") && stop()}
    >
      <span className="hold__label">{hinting ? hint : children}</span>
    </button>
  );
}

/**
 * Liquid heart for favourite buttons: when switched on it fills from the bottom with a wave and
 * gives a small pop; switched off it drains. Draws in currentColor.
 */
export function LiquidHeart({ on, size = 18 }: { on: boolean; size?: number }) {
  const clip = `lheart-${useId().replace(/:/g, "")}`;
  const heart = "M12 20s-7-4.4-9.2-9A5 5 0 0 1 12 6a5 5 0 0 1 9.2 5c-2.2 4.6-9.2 9-9.2 9z";
  return (
    <svg className={`lheart ${on ? "is-on" : ""}`} viewBox="0 0 24 24" width={size} height={size} aria-hidden>
      <defs>
        <clipPath id={clip}>
          <path d={heart} />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clip})`}>
        <g className="lheart__level">
          {/* Two wavelengths wide, so sliding it one wavelength loops seamlessly. */}
          <path className="lheart__wave" d="M-24 3q3-2.4 6 0t6 0 6 0 6 0 6 0 6 0 6 0 6 0V28h-48z" fill="currentColor" />
        </g>
      </g>
      <path d={heart} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
    </svg>
  );
}
