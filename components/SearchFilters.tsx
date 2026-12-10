"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { ADULT_GENRE, SEARCH_FILTER_KEYS } from "@/lib/anilist";
import { Icon } from "./Menu";

export type FilterValues = Record<string, string>;
type Option = { value: string; label: string; group?: string };


function MultiSelect({
  label,
  options,
  value,
  onChange,
  searchable,
}: {
  label: string;
  options: Option[];
  value: string[];
  onChange: (v: string[]) => void;
  searchable?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const shown = q ? options.filter((o) => o.label.toLowerCase().includes(q.toLowerCase())) : options;
  const text = value.length === 0 ? label : value.length === 1 ? options.find((o) => o.value === value[0])?.label ?? value[0] : `${label} · ${value.length}`;

  return (
    <div className={`fsel ${open ? "is-open" : ""} ${value.length ? "is-set" : ""}`} ref={ref}>
      <button type="button" className="fsel__btn" onClick={() => setOpen(!open)}>
        <span>{text}</span>
        <Icon name="chevron" size={14} />
      </button>
      {open ? (
        <div className="fsel__pop">
          {searchable ? <input autoFocus className="fsel__search" placeholder={`Find ${label.toLowerCase()}…`} value={q} onChange={(e) => setQ(e.target.value)} /> : null}
          {value.length ? (
            <button type="button" className="fsel__clear" onClick={() => onChange([])}>
              Clear {value.length} selected
            </button>
          ) : null}
          <div className="fsel__list">
            {shown.map((o, i) => (
              <div key={o.value}>
                {o.group && o.group !== shown[i - 1]?.group && !q ? <div className="fsel__group">{o.group}</div> : null}
                <label className="fsel__opt">
                  <input
                    type="checkbox"
                    checked={value.includes(o.value)}
                    onChange={(e) => onChange(e.target.checked ? [...value, o.value] : value.filter((v) => v !== o.value))}
                  />
                  {o.label}
                </label>
              </div>
            ))}
            {shown.length === 0 ? <p className="fsel__none">No matches.</p> : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** Two-handle slider for the average score, 0–100 (Min / Max); applies when a handle is let go. */
function ScoreRange({ min, max, onCommit }: { min: number; max: number; onCommit: (min: number, max: number) => void }) {
  const [open, setOpen] = useState(false);
  const [lo, setLo] = useState(min);
  const [hi, setHi] = useState(max);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setLo(min);
    setHi(max);
  }, [min, max]);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);
  const set = min > 0 || max < 100;
  const commit = () => onCommit(lo, hi);
  return (
    <div className={`fsel ${open ? "is-open" : ""} ${set ? "is-set" : ""}`} ref={ref}>
      <button type="button" className="fsel__btn" onClick={() => setOpen(!open)}>
        <span>{set ? `Score ${min}–${max}` : "Score"}</span>
        <Icon name="chevron" size={14} />
      </button>
      {open ? (
        <div className="fsel__pop srange">
          <div className="srange__head">
            <span className="srange__title">Average Score</span>
            {set ? (
              <button type="button" className="srange__reset" onClick={() => (setLo(0), setHi(100), onCommit(0, 100))}>
                Reset
              </button>
            ) : null}
          </div>
          <div className="srange__track">
            <span className="srange__fill" style={{ left: `${lo}%`, right: `${100 - hi}%` }} />
            <span className="srange__bubble" style={{ left: `${lo}%` }}>{lo}</span>
            <span className="srange__bubble" style={{ left: `${hi}%` }}>{hi}</span>
            <input
              type="range"
              min={0}
              max={100}
              value={lo}
              aria-label="Minimum score"
              onChange={(e) => setLo(Math.min(Number(e.target.value), hi))}
              onPointerUp={commit}
              onKeyUp={commit}
            />
            <input
              type="range"
              min={0}
              max={100}
              value={hi}
              aria-label="Maximum score"
              onChange={(e) => setHi(Math.max(Number(e.target.value), lo))}
              onPointerUp={commit}
              onKeyUp={commit}
            />
          </div>
          <div className="srange__vals">
            <span>Min: {lo}</span>
            <span>Max: {hi}</span>
          </div>
          <p className="srange__note">Average score out of 100. Applies when you let go.</p>
        </div>
      ) : null}
    </div>
  );
}

function Select({ label, options, value, onChange }: { label: string; options: Option[]; value: string; onChange: (v: string) => void }) {
  return (
    <label className={`fsel fsel--native ${value ? "is-set" : ""}`}>
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
        <option value="">{label}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <Icon name="chevron" size={14} />
    </label>
  );
}

export default function SearchFilters({
  values,
  genres,
  tags,
  formats,
  statuses,
  sorts,
  sortLabel = "Most popular",
  sources,
  countries,
  seasons,
  years,
}: {
  values: FilterValues;
  genres: Option[];
  tags: Option[];
  formats: Option[];
  statuses: Option[];
  sorts: Option[];
  /** What the sort menu says when no sort is picked (the default order). */
  sortLabel?: string;
  sources: Option[];
  countries: Option[];
  seasons: Option[];
  years: Option[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, startTransition] = useTransition();
  const [expanded, setExpanded] = useState(true);
  const list = (k: string) => (values[k] ? values[k].split(",").filter(Boolean) : []);

  function apply(next: FilterValues) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(next)) if (v && k !== "page") qs.set(k, v);
    startTransition(() => router.push(`${pathname}${qs.size ? `?${qs}` : ""}`, { scroll: false }));
  }
  const set = (k: string, v: string) => apply({ ...values, [k]: v });
  const setList = (k: string, v: string[]) => set(k, v.join(","));
  const active = SEARCH_FILTER_KEYS.some((k) => values[k]);

  return (
    <div className={`sfilters ${pending ? "is-pending" : ""}`}>
      <div className="sfilters__row">
        <MultiSelect label="Genres" options={genres} value={list("genres")} onChange={(v) => setList("genres", v)} />
        <MultiSelect label="Tags" options={tags} value={list("tags")} onChange={(v) => setList("tags", v)} searchable />
        <MultiSelect label="Formats" options={formats} value={list("formats")} onChange={(v) => setList("formats", v)} />
        <Select label="Status" options={statuses} value={values.status ?? ""} onChange={(v) => set("status", v)} />
        <Select label="Year" options={years} value={values.year ?? ""} onChange={(v) => set("year", v)} />
        <Select label={sortLabel} options={sorts} value={values.sort ?? ""} onChange={(v) => set("sort", v)} />
        <div className="sfilters__tools">
          <button
            type="button"
            className="sfilters__tool"
            title="Reset filters"
            disabled={!active}
            onClick={() => apply({ q: values.q ?? "", type: values.type ?? "" })}
          >
            <Icon name="rewatch" size={15} />
          </button>
          <button type="button" className="sfilters__tool" title={expanded ? "Fewer filters" : "More filters"} onClick={() => setExpanded(!expanded)}>
            <span style={{ display: "inline-flex", transform: expanded ? "rotate(180deg)" : undefined }}>
              <Icon name="chevron" size={15} />
            </span>
          </button>
        </div>
      </div>
      {expanded ? (
        <div className="sfilters__row">
          <Select label="Source" options={sources} value={values.source ?? ""} onChange={(v) => set("source", v)} />
          <Select label="Country" options={countries} value={values.country ?? ""} onChange={(v) => set("country", v)} />
          <ScoreRange
            min={Number(values.score) || 0}
            max={Number(values.scoreMax) || 100}
            onCommit={(a, b) => apply({ ...values, score: a > 0 ? String(a) : "", scoreMax: b < 100 ? String(b) : "" })}
          />
          {seasons.length ? (
            <Select label="Season" options={seasons} value={values.season ?? ""} onChange={(v) => set("season", v)} />
          ) : (
            // Manga only (anime get Season here instead).
            <Select
              label="Minimum chapters"
              options={[10, 25, 50, 100, 200, 500].map((n) => ({ value: String(n), label: `${n}+ chapters` }))}
              value={values.chapters ?? ""}
              onChange={(v) => set("chapters", v)}
            />
          )}
          <span className="sfilters__note">{values.type === "manga" && list("genres").includes(ADULT_GENRE) ? "Adult only" : "Non-adult only"}</span>
        </div>
      ) : null}
    </div>
  );
}
