"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "@/components/Menu";
import { perfTier } from "@/lib/device";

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
    const el = ref.current;
    cancelAnimationFrame(slide.current.raf);
    slide.current.raf = 0;
    if (el) el.style.scrollSnapType = "";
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

  // Velocity tilt (mouse / trackpad, and not on slow devices): while the row slides, its cards turn a
  // little with the speed (the track's data-tilt / --tilt, see globals.css), then settle. The frame loop
  // only runs while the row is moving.
  useEffect(() => {
    const el = node;
    if (!el || !matchMedia("(hover: hover) and (pointer: fine)").matches || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (perfTier() === "low") return;
    let raf = 0;
    let last = el.scrollLeft;
    let at = 0;
    let tilt = 0;
    const tick = (now: number) => {
      const speed = (el.scrollLeft - last) / Math.max(8, now - at); // px per ms
      last = el.scrollLeft;
      at = now;
      tilt += (Math.max(-8, Math.min(8, speed * -2.4)) - tilt) * 0.22;
      if (Math.abs(tilt) < 0.05 && Math.abs(speed) < 0.01) {
        raf = 0;
        delete el.dataset.tilt;
        el.style.removeProperty("--tilt");
        return;
      }
      el.dataset.tilt = "";
      el.style.setProperty("--tilt", tilt.toFixed(2));
      raf = requestAnimationFrame(tick);
    };
    const onScroll = () => {
      if (raf) return;
      at = performance.now() - 16;
      raf = requestAnimationFrame(tick);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      el.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(raf);
    };
  }, [node]);

  /** Glide to a scroll position; a new call carries on from wherever the last one was going. */
  const slideTo = useCallback(
    (target: number, ease: (t: number) => number, ms: number) => {      const el = ref.current;
      if (!el) return;
      cancelAnimationFrame(slide.current.raf);
      slide.current.target = target;
      const start = el.scrollLeft;
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
        el.scrollLeft = target;
        slide.current.raf = 0;
        el.style.scrollSnapType = "";
        measure();
        return;
      }
      el.style.scrollSnapType = "none"; // snapping would fight the slide
      const t0 = performance.now();
      const frame = (now: number) => {
        const t = Math.min(1, (now - t0) / ms);
        el.scrollLeft = start + (target - start) * ease(t);
        measure(); // the arrows follow the slide itself, not only scroll events
        if (t < 1) slide.current.raf = requestAnimationFrame(frame);
        else {
          slide.current.raf = 0;
          el.style.scrollSnapType = "";
        }
      };
      slide.current.raf = requestAnimationFrame(frame);
    },
    [measure],
  );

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
  // exactly, and on letting go glides on with the drag's speed and settles on a card edge.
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
      el.style.scrollSnapType = "none"; // snapping would fight the pointer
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
    const [a, b] = [el.children[0] as HTMLElement | undefined, el.children[1] as HTMLElement | undefined];
    const first = d.trail[0];
    const last = d.trail[d.trail.length - 1];
    // px per ms over the last few moves; none if the pointer rested before letting go.
    const v = first && last && performance.now() - last[0] < 80 && last[0] > first[0] ? (last[1] - first[1]) / (last[0] - first[0]) : 0;
    const pitch = a && b ? b.offsetLeft - a.offsetLeft : 0;
    if (!pitch) return (el.style.scrollSnapType = "");
    const max = el.scrollWidth - el.clientWidth;
    const target = Math.max(0, Math.min(max, Math.round((el.scrollLeft + Math.max(-3, Math.min(3, v)) * 260) / pitch) * pitch));
    if (Math.abs(target - el.scrollLeft) < 1) return (el.style.scrollSnapType = "");
    // Carry on at the speed the pointer let go with (a Hermite curve starting at that slope and ending at rest),
    // so letting go never jumps to a faster or slower pace than the drag had.
    const dist = target - el.scrollLeft;
    const ms = Math.min(900, Math.max(420, 300 + Math.abs(dist) * 0.5));
    const k = Math.max(0, Math.min(3, (v * ms) / dist));
    slideTo(target, (t) => (t ** 3 - 2 * t ** 2 + t) * k + (3 * t ** 2 - 2 * t ** 3), ms);
  };

  return {
    edge,
    go,
    /** Spread onto the scrolling track. */
    props: {
      ref: attach,
      onScroll: measure,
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
