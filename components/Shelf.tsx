"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "@/components/Menu";

// The one carousel behaviour every horizontal row of cards uses (Row, the manga shelves, the episode strip).
//
//  - Fit: on screens wider than a phone the row shows a whole number of cards. The number comes from the row's own
//    card size (--card-target on its track), so a row of big cards shows fewer than a row of small ones, and no card
//    is ever cut at rest. Phones keep free touch scrolling.
//  - Pages: the arrows move one page of whole cards with a fixed 420 ms ease-in-out slide. Clicking again while it
//    slides carries on from where the last click was going, so fast clicking never jumps back or stalls.
//  - Edges: arrows grey out at both ends, and hide when everything fits. data-start / data-end drive the edge fade
//    that phones use.

const SLIDE_MS = 420;
/** How quickly a released drag loses speed: it travels about its release speed times this, then rests. */
const COAST_MS = 240;
/** Below this width the row is a plain touch scroller. */
const FIT_FROM = 641;
const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

export function useShelf(resetKey?: unknown) {
  const ref = useRef<HTMLDivElement | null>(null);
  // The track can mount late (a shelf that waits for data), so it is tracked as state too.
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const attach = useCallback((n: HTMLDivElement | null) => {
    ref.current = n;
    setNode(n);
  }, []);
  const [edge, setEdge] = useState({ start: true, end: true });
  const slide = useRef<{ raf: number; target: number }>({ raf: 0, target: 0 });

  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const start = el.scrollLeft < 4;
    const end = el.scrollLeft + el.clientWidth >= el.scrollWidth - 4;
    setEdge((e) => (e.start === start && e.end === end ? e : { start, end }));
  }, []);

  const stop = useCallback(() => {
    cancelAnimationFrame(slide.current.raf);
    slide.current.raf = 0;
    if (ref.current) delete ref.current.dataset.moving;
  }, []);

  /** Cards on a page: as many whole cards as the track's width holds at this row's card size. */
  const fit = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const cs = getComputedStyle(el);
    const width = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const target = parseFloat(cs.getPropertyValue("--card-target"));
    const gap = parseFloat(cs.columnGap) || 16;
    if (innerWidth < FIT_FROM || !target || width <= 0) {
      el.removeAttribute("data-fit");
      el.style.removeProperty("--n");
      return;
    }
    const n = Math.min(12, Math.max(2, Math.round((width + gap) / (target + gap))));
    el.style.setProperty("--n", String(n));
    el.style.setProperty("--g", `${gap}px`);
    el.dataset.fit = "";
  }, []);

  useLayoutEffect(() => {
    const el = node;
    if (!el) return;
    let width = el.clientWidth;
    const refit = () => {
      fit();
      // A new card width moves every card: put the row back on a card edge.
      const [a, b] = [el.children[0] as HTMLElement | undefined, el.children[1] as HTMLElement | undefined];
      if (a && b && el.clientWidth !== width) {
        el.scrollLeft = Math.round(el.scrollLeft / (b.offsetLeft - a.offsetLeft)) * (b.offsetLeft - a.offsetLeft);
      }
      width = el.clientWidth;
      measure();
    };
    refit();
    const ro = new ResizeObserver(refit);
    ro.observe(el);
    // Cards added or swapped (a filter, a tab) change what scrolls.
    const mo = new MutationObserver(measure);
    mo.observe(el, { childList: true });
    return () => {
      ro.disconnect();
      mo.disconnect();
      stop();
    };
  }, [node, fit, measure, stop]);

  // A new set of cards (another tab) starts from the left.
  useEffect(() => {
    stop();
    ref.current?.scrollTo({ left: 0 });
    measure();
  }, [resetKey, stop, measure]);

  /** Glide to a scroll position; a new call carries on from wherever the last one was going. */
  const slideTo = useCallback(
    (target: number, ease: (t: number) => number, ms: number) => {
      const el = ref.current;
      if (!el) return;
      cancelAnimationFrame(slide.current.raf);
      slide.current.target = target;
      const start = el.scrollLeft;
      // No prefers-reduced-motion jump here on purpose: Windows reports it whenever its animation effects are off,
      // and then every arrow click and every release of a drag jumped to the next page instead of gliding.
      const t0 = performance.now();
      // Cards sliding under a still pointer must not lift and drop one by one (globals.css).
      el.dataset.moving = "";
      const frame = (now: number) => {
        const t = Math.min(1, (now - t0) / ms);
        el.scrollLeft = start + (target - start) * ease(t);
        measure(); // the arrows follow the slide itself, not only scroll events
        if (t < 1) slide.current.raf = requestAnimationFrame(frame);
        else {
          slide.current.raf = 0;
          delete el.dataset.moving;
        }
      };
      slide.current.raf = requestAnimationFrame(frame);
    },
    [measure],
  );

  /**
   * Letting go of a drag at v px/ms: the row keeps moving at that speed and slows down by friction until it
   * stops wherever it stops. No destination and no fixed time, so it can never snap to a card or a page.
   */
  const coast = useCallback((v0: number) => {
    const el = ref.current;
    if (!el || Math.abs(v0) < 0.05) return;
    const max = el.scrollWidth - el.clientWidth;
    cancelAnimationFrame(slide.current.raf);
    // Where it will come to rest, so an arrow click during the coast carries on from there.
    slide.current.target = Math.max(0, Math.min(max, el.scrollLeft + v0 * COAST_MS));
    el.dataset.moving = "";
    let v = v0;
    let x = el.scrollLeft;
    let then = performance.now();
    const frame = (now: number) => {
      const dt = Math.min(48, now - then);
      then = now;
      const k = Math.exp(-dt / COAST_MS);
      x += v * COAST_MS * (1 - k);
      v *= k;
      const hit = x <= 0 || x >= max;
      el.scrollLeft = Math.max(0, Math.min(max, x));
      measure();
      if (!hit && Math.abs(v) > 0.03) slide.current.raf = requestAnimationFrame(frame);
      else {
        slide.current.raf = 0;
        delete el.dataset.moving;
      }
    };
    slide.current.raf = requestAnimationFrame(frame);
  }, [measure]);

  const go = useCallback(
    (dir: 1 | -1) => {
      const el = ref.current;
      const [a, b] = [el?.children[0] as HTMLElement | undefined, el?.children[1] as HTMLElement | undefined];
      if (!el || !a || !b) return;
      const pitch = b.offsetLeft - a.offsetLeft;
      const gap = parseFloat(getComputedStyle(el).columnGap) || 0;
      // The fitted count when there is one (a width like 874.6 must not round a page down a card).
      const page = Number(el.style.getPropertyValue("--n")) || Math.max(1, Math.floor((el.clientWidth + gap) / pitch + 0.05));
      const max = el.scrollWidth - el.clientWidth;
      // From where the slide in progress is heading, so clicks add up.
      const from = slide.current.raf ? slide.current.target : el.scrollLeft;
      const target = Math.max(0, Math.min(max, (Math.round(from / pitch) + dir * page) * pitch));
      if (Math.abs(target - el.scrollLeft) < 1) return;
      slideTo(target, easeInOutCubic, SLIDE_MS);
    },
    [slideTo],
  );

  // Drag (mouse / pen). Moving past a few pixels while pressed takes over the row: it follows the pointer
  // exactly, and on letting go glides on with the drag's speed and stops where it stops (no snapping to a card).
  const drag = useRef<{ id: number; x: number; left: number; moved: boolean; trail: [number, number][] } | null>(null);
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    stop();
    if (e.pointerType === "touch" || e.button !== 0) return;
    drag.current = { id: e.pointerId, x: e.clientX, left: e.currentTarget.scrollLeft, moved: false, trail: [] };
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    const el = e.currentTarget;
    if (!d || d.id !== e.pointerId) return;
    if (!d.moved) {
      if (Math.abs(e.clientX - d.x) < 5) return;
      d.moved = true;
      // Start from where the pointer is now, so the row doesn't jump by the 5px it took to start.
      d.x = e.clientX;
      d.left = el.scrollLeft;
      getSelection()?.removeAllRanges();
      el.setPointerCapture(e.pointerId);
      el.dataset.drag = "";
    }
    el.scrollLeft = d.left - (e.clientX - d.x);
    d.trail.push([performance.now(), el.scrollLeft]);
    if (d.trail.length > 6) d.trail.shift();
  };
  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    const el = e.currentTarget;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    if (!d.moved) return;
    delete el.dataset.drag;
    // The click that ends a drag must not open the card under the pointer.
    const swallow = (c: MouseEvent) => (c.stopPropagation(), c.preventDefault());
    window.addEventListener("click", swallow, { capture: true, once: true });
    setTimeout(() => window.removeEventListener("click", swallow, true), 50);
    const first = d.trail[0];
    const last = d.trail[d.trail.length - 1];
    // px per ms over the last few moves; none if the pointer rested before letting go.
    const v = first && last && performance.now() - last[0] < 80 && last[0] > first[0] ? (last[1] - first[1]) / (last[0] - first[0]) : 0;
    coast(Math.max(-3, Math.min(3, v)));
  };

  // Wheel / trackpad scrolls get the same still cards as a glide, until the row has rested a moment.
  const rest = useRef(0);
  const onScroll = () => {
    const el = ref.current;
    measure();
    if (!el) return;
    el.dataset.moving = "";
    clearTimeout(rest.current);
    rest.current = window.setTimeout(() => {
      if (!slide.current.raf) delete el.dataset.moving;
    }, 120);
  };

  return {
    edge,
    go,
    /** Spread onto the scrolling track. */
    props: {
      ref: attach,
      onScroll,
      // Touching, dragging or wheeling the row takes over from a slide in progress.
      onPointerDown,
      onPointerMove,
      onPointerUp: endDrag,
      onPointerCancel: endDrag,
      onDragStart: (e: React.DragEvent) => e.preventDefault(),
      onWheel: stop,
      "data-start": edge.start,
      "data-end": edge.end,
    },
  };
}

/** The previous / next pill, the same on every row; hidden (but keeping its space) when all cards fit. */
export function ShelfArrows({ shelf }: { shelf: ReturnType<typeof useShelf> }) {
  const idle = shelf.edge.start && shelf.edge.end;
  return (
    <div className="pager-pill shelf__arrows" data-idle={idle}>
      <button onClick={() => shelf.go(-1)} aria-label="Previous cards" disabled={shelf.edge.start}>
        <Icon name="prev" size={14} />
      </button>
      <button onClick={() => shelf.go(1)} aria-label="Next cards" disabled={shelf.edge.end}>
        <Icon name="next" size={14} />
      </button>
    </div>
  );
}
