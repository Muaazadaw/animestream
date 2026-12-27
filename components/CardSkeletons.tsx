"use client";

import { useLayoutEffect, useRef, useState } from "react";

/**
 * Placeholder cards in a grid of posters: enough to finish the row the real cards end on, and `rows` full rows
 * more, however many columns the grid has. `sentinel` gets the first one, to load the next page when it comes near.
 */
export default function CardSkeletons({ after = 0, rows = 1, sentinel }: { after?: number; rows?: number; sentinel?: React.RefObject<HTMLSpanElement | null> }) {
  const own = useRef<HTMLSpanElement>(null);
  const ref = sentinel ?? own;
  // Until it's measured: up to the next multiple of 12, which leaves no holes in 2, 3, 4 or 6 columns.
  const [cols, setCols] = useState(12);
  useLayoutEffect(() => {
    const grid = ref.current?.parentElement;
    if (!grid) return;
    const ro = new ResizeObserver(() => setCols(getComputedStyle(grid).gridTemplateColumns.split(" ").length));
    ro.observe(grid);
    return () => ro.disconnect();
  }, [ref]);
  const fill = (cols - (after % cols)) % cols;
  return Array.from({ length: fill + (cols === 12 ? 12 : rows * cols) }, (_, i) => (
    <span key={i} ref={i ? undefined : ref} className="pcard" aria-hidden="true">
      <span className="pcard__img skel" />
      <span className="skel skel--line pcard__line" />
      <span className="skel skel--line pcard__line" />
    </span>
  ));
}
