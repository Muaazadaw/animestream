"use client";

import { useEffect, useRef, useState } from "react";

/** A title's tags: a few rows of them, and the rest behind "Show all". */
export default function TagCloud({ tags }: { tags: string[] }) {
  const box = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  // Whether there is more than the closed rows, and how tall all of it is, so the box glides to exactly that.
  const [more, setMore] = useState(tags.length > 8);
  const [full, setFull] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      setFull(el.scrollHeight);
      setMore(el.scrollHeight > parseFloat(getComputedStyle(el).getPropertyValue("--rows")) + 4);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <div className={`mtags ${open ? "is-open" : ""}`}>
      <h3 className="detail__h">Tags</h3>
      <ul ref={box} className="mtags__list" style={{ "--full": `${full}px` } as React.CSSProperties} aria-label="Tags">
        {tags.map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ul>
      {more ? (
        <button type="button" className="readmore__btn" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Show less" : `Show all ${tags.length}`}
        </button>
      ) : null}
    </div>
  );
}

/** Holds the tags' place while they load. */
export function TagCloudSkeleton() {
  return (
    <div className="mtags" aria-hidden="true">
      <h3 className="detail__h">Tags</h3>
      <ul className="mtags__list">
        {[92, 128, 74, 110, 146, 88, 120, 70].map((w, i) => (
          <li key={i} className="skel" style={{ width: w }} />
        ))}
      </ul>
    </div>
  );
}
