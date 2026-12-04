"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ListStatus } from "@/lib/state";
import { listStatuses } from "./ListStatusButton";
import { Icon } from "./Menu";

/**
 * A pop-over anchored to a field. It's positioned on the screen (not inside the editor, whose
 * body scrolls and would cut it off): below the field, or above when there's no room. Escape
 * or a tap outside closes it without closing the editor.
 */
function usePopover(width: number) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState<React.CSSProperties>({ visibility: "hidden" });

  useLayoutEffect(() => {
    if (!open) return setStyle({ visibility: "hidden" });
    const place = () => {
      const a = anchor.current?.getBoundingClientRect();
      const h = pop.current?.offsetHeight ?? 0;
      if (!a) return;
      const w = Math.min(Math.max(width, a.width), window.innerWidth - 16);
      const left = Math.min(Math.max(8, a.left), window.innerWidth - w - 8);
      const below = a.bottom + 6 + h <= window.innerHeight - 8 || a.top - 6 - h < 8;
      setStyle({ left, width: w, top: below ? a.bottom + 6 : a.top - 6 - h });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [open, width]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!pop.current?.contains(t) && !anchor.current?.contains(t)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopImmediatePropagation();
      setOpen(false);
      anchor.current?.focus();
    };
    // The editor body scrolling moves the field away from its pop-over: close it.
    const onScroll = (e: Event) => !pop.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open]);

  return { open, setOpen, anchor, pop, style };
}

/** Status picker: the statuses with their icon and colour, a tick on the one picked. */
export function StatusField({ value, onChange, manga }: { value: ListStatus | ""; onChange: (s: ListStatus | "") => void; manga: boolean }) {
  const { open, setOpen, anchor, pop, style } = usePopover(200);
  const options: { id: ListStatus | ""; label: string; icon: string }[] = [{ id: "", label: "Not set", icon: "plus" }, ...listStatuses(manga)];
  const cur = options.find((o) => o.id === value) ?? options[0];
  const tone = (id: string) => `lst--${id ? id.toLowerCase() : "none"}`;
  const pick = (id: ListStatus | "") => {
    onChange(id);
    setOpen(false);
    anchor.current?.focus();
  };

  return (
    <>
      <button
        ref={anchor}
        type="button"
        className={`lfield ${tone(cur.id)} ${open ? "is-open" : ""}`}
        onClick={() => setOpen(!open)}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <Icon name={cur.icon} size={15} />
        <span>{cur.label}</span>
        <Icon name="chevron" size={14} />
      </button>
      {open ? createPortal(
        <div ref={pop} className="lpop lmenu" style={style} role="listbox">
          {options.map((o) => (
            <button
              key={o.id || "none"}
              type="button"
              role="option"
              aria-selected={o.id === value}
              className={`lmenu__item ${tone(o.id)} ${o.id === value ? "is-on" : ""}`}
              onClick={() => pick(o.id)}
            >
              <Icon name={o.icon} size={15} />
              <span>{o.label}</span>
              {o.id === value ? <Icon name="check" size={14} /> : null}
            </button>
          ))}
        </div>,
        document.body,
      ) : null}
    </>
  );
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const pad = (n: number) => String(n).padStart(2, "0");
/** "YYYY-MM-DD" for a local date. */
const iso = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;
const todayIso = () => {
  const t = new Date();
  return iso(t.getFullYear(), t.getMonth(), t.getDate());
};

/** Date picker: a month calendar with month and year pickers, Clear and Today. Value is "YYYY-MM-DD" or "". */
export function DateField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { open, setOpen, anchor, pop, style } = usePopover(288);
  const [view, setView] = useState({ y: 0, m: 0 });
  // Which list replaces the days: months or years.
  const [mode, setMode] = useState<"days" | "months" | "years">("days");
  const yearsRef = useRef<HTMLDivElement>(null);

  const openPicker = () => {
    const [y, m] = (value || todayIso()).split("-").map(Number);
    setView({ y, m: m - 1 });
    setMode("days");
    setOpen(!open);
  };
  useEffect(() => {
    if (mode === "years") yearsRef.current?.querySelector(".is-on")?.scrollIntoView({ block: "center" });
  }, [mode]);

  const pick = (v: string) => {
    onChange(v);
    setOpen(false);
    anchor.current?.focus();
  };
  const shift = (by: number) => setView(({ y, m }) => ({ y: y + Math.floor((m + by) / 12), m: (((m + by) % 12) + 12) % 12 }));

  // Six weeks from the Sunday on or before the 1st.
  const first = new Date(view.y, view.m, 1);
  const cells = Array.from({ length: 42 }, (_, i) => {
    const d = new Date(view.y, view.m, 1 - first.getDay() + i);
    return { v: iso(d.getFullYear(), d.getMonth(), d.getDate()), day: d.getDate(), out: d.getMonth() !== view.m };
  });
  const today = todayIso();
  const thisYear = new Date().getFullYear();
  const years = Array.from({ length: thisYear - 1960 + 2 }, (_, i) => thisYear + 1 - i);
  const label = value ? new Date(`${value}T00:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "Pick a date";

  return (
    <>
      <button ref={anchor} type="button" className={`lfield ${value ? "" : "is-empty"} ${open ? "is-open" : ""}`} onClick={openPicker} aria-haspopup="dialog" aria-expanded={open}>
        <span>{label}</span>
        <Icon name="calendar" size={15} />
      </button>
      {open ? createPortal(
        <div ref={pop} className="lpop lcal" style={style} role="dialog" aria-label="Pick a date">
          <div className="lcal__head">
            <button type="button" className="lcal__nav" onClick={() => shift(-1)} aria-label="Previous month">
              <Icon name="prev" size={16} />
            </button>
            <button type="button" className={`lcal__sel ${mode === "months" ? "is-open" : ""}`} onClick={() => setMode(mode === "months" ? "days" : "months")}>
              {MONTHS[view.m]} <Icon name="chevron" size={13} />
            </button>
            <button type="button" className={`lcal__sel ${mode === "years" ? "is-open" : ""}`} onClick={() => setMode(mode === "years" ? "days" : "years")}>
              {view.y} <Icon name="chevron" size={13} />
            </button>
            <button type="button" className="lcal__nav" onClick={() => shift(1)} aria-label="Next month">
              <Icon name="next" size={16} />
            </button>
          </div>

          {mode === "months" ? (
            <div className="lcal__list lcal__list--months">
              {MONTHS.map((n, i) => (
                <button key={n} type="button" className={i === view.m ? "is-on" : ""} onClick={() => (setView({ ...view, m: i }), setMode("days"))}>
                  {n}
                </button>
              ))}
            </div>
          ) : mode === "years" ? (
            <div className="lcal__list lcal__list--years" ref={yearsRef}>
              {years.map((y) => (
                <button key={y} type="button" className={y === view.y ? "is-on" : ""} onClick={() => (setView({ ...view, y }), setMode("days"))}>
                  {y}
                </button>
              ))}
            </div>
          ) : (
            <div className="lcal__grid" role="grid">
              {DAYS.map((d) => (
                <span key={d} className="lcal__dow">
                  {d}
                </span>
              ))}
              {cells.map((c) => (
                <button
                  key={c.v}
                  type="button"
                  className={`lcal__day ${c.out ? "is-out" : ""} ${c.v === today ? "is-today" : ""} ${c.v === value ? "is-on" : ""}`}
                  onClick={() => pick(c.v)}
                  aria-label={c.v}
                  aria-pressed={c.v === value}
                >
                  {c.day}
                </button>
              ))}
            </div>
          )}

          <div className="lcal__foot">
            <button type="button" onClick={() => pick("")}>
              Clear
            </button>
            <button type="button" onClick={() => pick(today)}>
              Today
            </button>
          </div>
        </div>,
        document.body,
      ) : null}
    </>
  );
}
