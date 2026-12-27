"use client";

import { useEffect, useRef, useState } from "react";

/** A title's tags: two rows of them, and the rest behind "Show all", in a small box that scrolls by itself. */
export default function TagCloud({ tags }: { tags: string[] }) {
  const box = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  // Whether there is more than the two rows, and how tall all of it is, so the box glides to exactly that. Only a
  // really long list gets a scrollbar: one for the last few pixels is just in the way.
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

  // How far there is still to scroll each way decides how much that edge fades.
  const fade = ({ currentTarget: el }: React.UIEvent<HTMLUListElement>) => {
    el.style.setProperty("--fade-t", `${Math.min(28, el.scrollTop)}px`);
    el.style.setProperty("--fade-b", `${Math.min(28, el.scrollHeight - el.clientHeight - el.scrollTop)}px`);
  };

  return (
    <div className={`mtags ${open ? "is-open" : ""}`}>
      <span className="mtags__label">Tags</span>
      <ul ref={box} className="mtags__list" style={{ "--full": `${full}px`, "--open": `${full > 300 ? 244 : full}px` } as React.CSSProperties} tabIndex={open ? 0 : undefined} aria-label="Tags" onScroll={fade}>
        {tags.map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ul>
      {more ? (
        <button
          type="button"
          className="mtags__more"
          aria-expanded={open}
          onClick={() => {
            if (open) box.current?.scrollTo({ top: 0 });
            setOpen(!open);
          }}
        >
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
      <span className="mtags__label">Tags</span>
      <ul className="mtags__list">
        {[92, 128, 74, 110, 146, 88, 120, 70, 132, 96].map((w, i) => (
          <li key={i} className="skel" style={{ width: w }} />
        ))}
      </ul>
      <span className="mtags__more skel" style={{ width: 104 }} />
    </div>
  );
}
