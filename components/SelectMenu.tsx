"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

// Every native <select> on the site opens this menu instead of the browser's own list (the grey
// system dropdown), so they all look like the Formats filter. It listens at the document, so each
// <select> keeps working as it is (value, onChange, keyboard) without being touched; picking an
// option sets the select's value and fires its change event.

type Item = { value: string; label: string; disabled: boolean; group: string | null };
type Open = { select: HTMLSelectElement; items: Item[]; rect: DOMRect; at: number };

const POP_MAX = 320;

function itemsOf(select: HTMLSelectElement): Item[] {
  return Array.from(select.options).map((o) => ({
    value: o.value,
    label: o.text,
    disabled: o.disabled,
    group: o.parentElement instanceof HTMLOptGroupElement ? o.parentElement.label : null,
  }));
}

export default function SelectMenu() {
  const [open, setOpen] = useState<Open | null>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const openRef = useRef<Open | null>(null);
  openRef.current = open;

  useEffect(() => {
    const show = (select: HTMLSelectElement) => {
      const items = itemsOf(select);
      setOpen({ select, items, rect: select.getBoundingClientRect(), at: Math.max(0, select.selectedIndex) });
    };
    const eligible = (t: EventTarget | null): t is HTMLSelectElement =>
      t instanceof HTMLSelectElement && !t.multiple && !t.disabled && t.size <= 1;

    const onMouseDown = (e: MouseEvent) => {
      if (e.button !== 0 || !eligible(e.target)) return;
      e.preventDefault();
      e.target.focus();
      if (openRef.current?.select === e.target) setOpen(null);
      else show(e.target);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      const cur = openRef.current;
      if (cur) {
        if (e.key === "Escape") {
          e.preventDefault();
          setOpen(null);
        } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          const dir = e.key === "ArrowDown" ? 1 : -1;
          let n = cur.at;
          do n = (n + dir + cur.items.length) % cur.items.length;
          while (cur.items[n].disabled && n !== cur.at);
          setOpen({ ...cur, at: n });
        } else if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          pick(cur, cur.at);
        } else if (e.key === "Tab") setOpen(null);
        return;
      }
      if (eligible(e.target) && (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ")) {
        e.preventDefault();
        show(e.target);
      }
    };
    const onDown = (e: Event) => {
      if (openRef.current && !popRef.current?.contains(e.target as Node) && !(e.target instanceof HTMLSelectElement)) setOpen(null);
    };
    // Scrolling the list itself must not close it; only the page moving away from the field does.
    const closeOnPageScroll = (e: Event) => {
      if (!popRef.current?.contains(e.target as Node)) setOpen(null);
    };
    const close = () => setOpen(null);

    document.addEventListener("mousedown", onMouseDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("mousedown", onDown);
    window.addEventListener("scroll", closeOnPageScroll, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", onMouseDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("scroll", closeOnPageScroll, true);
      window.removeEventListener("resize", close);
    };
  }, []);

  // The highlighted option stays in view.
  useEffect(() => {
    popRef.current?.querySelector<HTMLElement>(".dd__opt.is-at")?.scrollIntoView({ block: "nearest" });
  }, [open?.at]);

  function pick(cur: Open, index: number) {
    const item = cur.items[index];
    if (!item || item.disabled) return;
    const { select } = cur;
    if (select.value !== item.value) {
      // React watches the native value setter; go through the prototype's so it notices the change.
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set?.call(select, item.value);
      select.dispatchEvent(new Event("input", { bubbles: true }));
      select.dispatchEvent(new Event("change", { bubbles: true }));
    }
    setOpen(null);
    select.focus();
  }

  if (!open) return null;
  const { rect, items, select } = open;
  const below = window.innerHeight - rect.bottom;
  const up = below < 200 && rect.top > below;
  const width = Math.max(rect.width, 160);
  const left = Math.min(Math.max(8, rect.left), window.innerWidth - width - 8);
  const style: React.CSSProperties = {
    left,
    width,
    maxHeight: Math.min(POP_MAX, (up ? rect.top : below) - 16),
    ...(up ? { bottom: window.innerHeight - rect.top + 6 } : { top: rect.bottom + 6 }),
    // Grows out of the field it opens from (origin-aware), above or below it.
    transformOrigin: up ? "50% 100%" : "50% 0",
  };

  return createPortal(
    <div ref={popRef} className="dd__pop" style={style} role="listbox">
      {items.map((it, i) => (
        <div key={`${it.value}-${i}`}>
          {it.group && it.group !== items[i - 1]?.group ? <div className="dd__group">{it.group}</div> : null}
          <button
            type="button"
            role="option"
            aria-selected={i === select.selectedIndex}
            disabled={it.disabled}
            className={`dd__opt ${i === select.selectedIndex ? "is-selected" : ""} ${i === open.at ? "is-at" : ""}`}
            onMouseEnter={() => setOpen((o) => (o ? { ...o, at: i } : o))}
            onClick={() => pick(open, i)}
          >
            <span>{it.label}</span>
            {i === select.selectedIndex ? <i aria-hidden>✓</i> : null}
          </button>
        </div>
      ))}
    </div>,
    document.body,
  );
}
