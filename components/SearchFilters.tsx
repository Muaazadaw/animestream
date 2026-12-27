"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { SEARCH_FILTER_KEYS } from "@/lib/anilist";
import { ADULT_GENRE, MANGA_GENRES, MANGA_THEMES, OR_LIMIT } from "@/lib/search-genres";
import { Icon } from "./Menu";

export type FilterValues = Record<string, string>;
type Option = { value: string; label: string; group?: string };

/** A menu under its button: a click elsewhere or Escape closes it. */
function usePop() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return { open, setOpen, ref };
}

function MultiSelect({
  label,
  empty,
  options,
  value,
  onChange,
  searchable,
}: {
  label: string;
  /** What the button says while nothing is picked (defaults to the label). */
  empty?: string;
  options: Option[];
  value: string[];
  onChange: (v: string[]) => void;
  searchable?: boolean;
}) {
  const { open, setOpen, ref } = usePop();
  const [q, setQ] = useState("");

  const shown = q ? options.filter((o) => o.label.toLowerCase().includes(q.toLowerCase())) : options;
  const text = value.length === 0 ? (empty ?? label) : value.length === 1 ? options.find((o) => o.value === value[0])?.label ?? value[0] : `${label} · ${value.length}`;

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

type GenrePick = { genres: string[]; exclude: string[]; match: string };
const isPick = (g: string) => g !== ADULT_GENRE;
/** The few names that read better than what links and the databases call them. */
const GENRE_LABEL: Record<string, string> = { [ADULT_GENRE]: "Adult (18+)", "Mahou Shoujo": "Magical Girls" };

/** Manga's genres and themes in one panel. A click includes one, a second leaves out the titles that have it, a third clears it. */
function GenrePicker({ genres, exclude, match, onChange }: GenrePick & { onChange: (v: GenrePick) => void }) {
  const { open, setOpen, ref } = usePop();
  const any = match === "or";
  const full = any && genres.filter(isPick).length >= OR_LIMIT;
  const n = genres.length + exclude.length;
  const without = (list: string[], g: string) => list.filter((x) => x !== g);
  const cycle = (g: string) =>
    onChange({
      match,
      genres: genres.includes(g) || exclude.includes(g) ? without(genres, g) : [...genres, g],
      // Adult titles are left out anyway, so that box is only on or off.
      exclude: genres.includes(g) && isPick(g) ? [...exclude, g] : without(exclude, g),
    });
  const box = (g: string) => {
    const state = genres.includes(g) ? "included" : exclude.includes(g) ? "excluded" : null;
    const label = GENRE_LABEL[g] ?? g;
    return (
      <button key={g} type="button" className={`gpick__opt ${state ? `is-${state}` : ""}`} aria-label={state ? `${label}, ${state}` : label} disabled={!state && full && isPick(g)} onClick={() => cycle(g)}>
        <i>{state ? <Icon name={state === "included" ? "check" : "close"} size={11} /> : null}</i>
        <span>{label}</span>
      </button>
    );
  };

  return (
    <div className={`fsel fsel--wide ${open ? "is-open" : ""} ${n ? "is-set" : ""}`} ref={ref}>
      <button type="button" className="fsel__btn" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>{n === 0 ? "Any genre" : n === 1 ? `${exclude.length ? "Not " : ""}${GENRE_LABEL[genres[0]] ?? genres[0] ?? GENRE_LABEL[exclude[0]] ?? exclude[0]}` : `Genres · ${n}`}</span>
        <Icon name="chevron" size={14} />
      </button>
      {open ? (
        <div className="fsel__pop gpick" role="group" aria-label="Genres">
          <div className="gpick__head">
            <span className="gpick__title">Match</span>
            <div className="sidetabs" style={{ "--i": any ? 1 : 0, "--n": 2 } as React.CSSProperties}>
              <button type="button" aria-pressed={!any} title="Titles with all of them" className={any ? "" : "is-active"} onClick={() => any && onChange({ genres, exclude, match: "" })}>
                And
              </button>
              <button
                type="button"
                aria-pressed={any}
                title="Titles with at least one of them"
                className={any ? "is-active" : ""}
                onClick={() => !any && onChange({ genres: [...genres.filter((g) => !isPick(g)), ...genres.filter(isPick).slice(0, OR_LIMIT)], exclude, match: "or" })}
              >
                Or
              </button>
            </div>
            <span className="gpick__hint">{full ? `Or takes ${OR_LIMIT} at most` : "Click to include, again to exclude"}</span>
            {n ? (
              <button type="button" className="gpick__clear" onClick={() => onChange({ genres: [], exclude: [], match })}>
                Clear {n}
              </button>
            ) : null}
          </div>
          <div className="gpick__body">
            <h3 className="gpick__title">Genres</h3>
            <div className="gpick__grid">{MANGA_GENRES.map(box)}</div>
            <h3 className="gpick__title">Themes</h3>
            <div className="gpick__grid">{MANGA_THEMES.map(box)}</div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** "From – To" number boxes (release year, average score, chapters); applies when you leave a box or press Enter. */
function RangeField({
  label,
  from,
  to,
  placeholders,
  max,
  onCommit,
}: {
  label: string;
  from: string;
  to: string;
  placeholders: [string, string];
  max?: number;
  onCommit: (from: string, to: string) => void;
}) {
  const [a, setA] = useState(from);
  const [b, setB] = useState(to);
  useEffect(() => {
    setA(from);
    setB(to);
  }, [from, to]);
  const clean = (v: string) => {
    const digits = v.replace(/\D/g, "").slice(0, 4);
    return max !== undefined && Number(digits) > max ? String(max) : digits;
  };
  const commit = () => {
    // A range the wrong way round is put right rather than matching nothing.
    const [x, y] = a && b && Number(a) > Number(b) ? [b, a] : [a, b];
    if (x !== from || y !== to) onCommit(x, y);
  };
  const keys = (e: React.KeyboardEvent) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur();
  return (
    <div className="rfield">
      <span className="rfield__label">{label}</span>
      <div className="rfield__row">
        <input inputMode="numeric" placeholder={placeholders[0]} value={a} onChange={(e) => setA(clean(e.target.value))} onBlur={commit} onKeyDown={keys} aria-label={`${label} ${placeholders[0]}`} />
        <span aria-hidden>–</span>
        <input inputMode="numeric" placeholder={placeholders[1]} value={b} onChange={(e) => setB(clean(e.target.value))} onBlur={commit} onKeyDown={keys} aria-label={`${label} ${placeholders[1]}`} />
      </div>
    </div>
  );
}

/** The average score as a two-handle slider, shown as 0–10 (0–100 underneath, like AniList), in the grid like the other filters; applies when a handle is let go. */
function ScoreSlider({ min, max, onCommit }: { min: number; max: number; onCommit: (min: number, max: number) => void }) {
  const [lo, setLo] = useState(min);
  const [hi, setHi] = useState(max);
  useEffect(() => {
    setLo(min);
    setHi(max);
  }, [min, max]);
  const commit = () => (lo !== min || hi !== max) && onCommit(lo, hi);
  return (
    <div className="ffield">
      <span className="ffield__label">Average score</span>
      <div className="sslider">
        <div className="sslider__track">
          <span className="sslider__fill" style={{ left: `${lo}%`, right: `${100 - hi}%` }} />
          <input type="range" min={0} max={100} value={lo} aria-label="Minimum score" aria-valuetext={String(lo / 10)} onChange={(e) => setLo(Math.min(Number(e.target.value), hi))} onPointerUp={commit} onKeyUp={commit} />
          <input type="range" min={0} max={100} value={hi} aria-label="Maximum score" aria-valuetext={String(hi / 10)} onChange={(e) => setHi(Math.max(Number(e.target.value), lo))} onPointerUp={commit} onKeyUp={commit} />
        </div>
        <span className="sslider__vals">
          {lo / 10} – {hi / 10}
        </span>
      </div>
    </div>
  );
}

/** A filter with its name above it. */
function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="ffield">
      <span className="ffield__label">{label}</span>
      {children}
    </div>
  );
}

function Select({ label, options, value, onChange }: { label: string; options: Option[]; value: string; onChange: (v: string) => void }) {
  return (
    <label className={`fsel fsel--native ${value ? "is-set" : ""}`}>
      <select value={options.some((o) => o.value === value && o.label === label) ? "" : value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
        <option value="">{label}</option>
        {/* The empty choice already reads as this label ("Most popular"): don't list it twice. */}
        {options.filter((o) => o.label !== label).map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <Icon name="chevron" size={14} />
    </label>
  );
}

/** The filters in the part that folds away. */
const MORE_KEYS = ["year", "yearFrom", "yearTo", "season", "chapters", "chaptersMax", "source", "country", "score", "scoreMax"];

export default function SearchFilters({
  values: urlValues,
  genres,
  tags,
  formats,
  statuses,
  sorts,
  sortLabel = "Most popular",
  sources,
  countries,
  seasons,
}: {
  values: FilterValues;
  /** Genres and tags of the anime search; manga has its own picker. */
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
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [loading, startTransition] = useTransition();
  // A pick waiting for its search to be sent counts as loading too.
  const [waiting, setWaiting] = useState(false);
  const pending = loading || waiting;
  // The results below aren't part of this component: mark the page while a new search loads, so they dim and show it's working.
  useEffect(() => {
    document.documentElement.toggleAttribute("data-search-pending", pending);
    return () => document.documentElement.removeAttribute("data-search-pending");
  }, [pending]);
  // The second half of the filters: null is "not chosen", which is open on computers and closed on phones (the
  // stylesheet decides, so nothing jumps), where they filled the screen before the first result.
  const [expanded, setExpanded] = useState<boolean | null>(null);
  // The filters as last picked: a second pick while the first search is still loading builds on the first,
  // not on the URL the page was rendered with. A new URL (its results, or back / forward) resets them, unless
  // a pick is still waiting to be sent.
  const [values, setValues] = useState(urlValues);
  const urlKey = JSON.stringify(urlValues);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    if (!timer.current) setValues(JSON.parse(urlKey));
  }, [urlKey]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const list = (k: string) => (values[k] ? values[k].split(",").filter(Boolean) : []);

  /** Shows the picks at once; the search follows after a short pause (`wait` ms), so ticking several boxes is one search, not one each. */
  function apply(next: FilterValues, wait = 0) {
    setValues(next);
    clearTimeout(timer.current);
    const go = () => {
      timer.current = undefined;
      setWaiting(false);
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(next)) if (v && k !== "page") qs.set(k, v);
      startTransition(() => router.push(`${pathname}${qs.size ? `?${qs}` : ""}`, { scroll: false }));
    };
    if (wait) (setWaiting(true), (timer.current = setTimeout(go, wait)));
    else go();
  }
  const set = (k: string, v: string) => apply({ ...values, [k]: v });
  const setList = (k: string, v: string[]) => apply({ ...values, [k]: v.join(",") }, 350);
  const manga = values.type === "manga";
  const active = SEARCH_FILTER_KEYS.some((k) => values[k]);
  // One of them is in use: never hide it unasked.
  const open = expanded ?? (MORE_KEYS.some((k) => values[k]) ? true : null);

  return (
    <div className={`sfilters ${open === null ? "is-auto" : open ? "is-open" : "is-shut"} ${pending ? "is-pending" : ""}`}>
      <div className="sfgrid">
        {manga ? (
          <div className="ffield ffield--genres">
            <span className="ffield__label">Genres</span>
            {/* Longer than the other menus' pause: excluding one is two clicks, and only the second should search. */}
            <GenrePicker genres={list("genres")} exclude={list("exclude")} match={values.match ?? ""} onChange={(v) => apply({ ...values, genres: v.genres.join(","), exclude: v.exclude.join(","), match: v.match }, 700)} />
          </div>
        ) : (
          <>
            <Field label="Genres">
              <MultiSelect label="Genres" empty="Any genre" options={genres} value={list("genres")} onChange={(v) => setList("genres", v)} />
            </Field>
            <Field label="Tags">
              <MultiSelect label="Tags" empty="Any tag" options={tags} value={list("tags")} onChange={(v) => setList("tags", v)} searchable />
            </Field>
          </>
        )}
        <Field label="Format">
          <MultiSelect label="Formats" empty="Any format" options={formats} value={list("formats")} onChange={(v) => setList("formats", v)} />
        </Field>
        <Field label="Status">
          <Select label="Any status" options={statuses} value={values.status ?? ""} onChange={(v) => set("status", v)} />
        </Field>
        <Field label="Sort by">
          <Select label={sortLabel} options={sorts} value={values.sort ?? ""} onChange={(v) => set("sort", v)} />
        </Field>
        <div className="ffield">
          <span className="ffield__label ffield__label--tools">
            <span>Reset</span>
            <span>
              <span className="sfword--open">Collapse</span>
              <span className="sfword--shut">Expand</span>
            </span>
          </span>
          <div className="sfilters__tools">
            <button type="button" className="sfilters__tool" title="Reset filters" disabled={!active} onClick={() => apply({ q: values.q ?? "", type: values.type ?? "" })}>
              <Icon name="rewatch" size={15} />
            </button>
            <button type="button" className="sfilters__tool" title="More or fewer filters" onClick={() => setExpanded(!(open ?? !window.matchMedia("(max-width: 760px)").matches))}>
              <span className="sfilters__caret">
                <Icon name="chevron" size={15} />
              </span>
            </button>
          </div>
        </div>
        <div className="sfmore">
            <RangeField
              label="Release year"
              from={values.yearFrom ?? values.year ?? ""}
              to={values.yearTo ?? values.year ?? ""}
              placeholders={["From", "To"]}
              onCommit={(f, t) => apply({ ...values, year: "", yearFrom: f, yearTo: t })}
            />
            {manga ? (
              <RangeField
                label="Chapters"
                from={values.chapters ?? ""}
                to={values.chaptersMax ?? ""}
                placeholders={["Min", "Max"]}
                onCommit={(f, t) => apply({ ...values, chapters: f, chaptersMax: t })}
              />
            ) : (
              <Field label="Season">
                <Select label="Any season" options={seasons} value={values.season ?? ""} onChange={(v) => set("season", v)} />
              </Field>
            )}
            <Field label="Source">
              <Select label="Any source" options={sources} value={values.source ?? ""} onChange={(v) => set("source", v)} />
            </Field>
            <Field label="Country of origin">
              <Select label="Any country" options={countries} value={values.country ?? ""} onChange={(v) => set("country", v)} />
            </Field>
            <Field label="Adult content">
              <div className="sfilters__adultbox">{manga && list("genres").includes(ADULT_GENRE) ? "Adult only" : "Non-adult only"}</div>
            </Field>
            <ScoreSlider
              min={Number(values.score) || 0}
              max={Number(values.scoreMax) || 100}
              onCommit={(a, b) => apply({ ...values, score: a > 0 ? String(a) : "", scoreMax: b < 100 ? String(b) : "" })}
            />
        </div>
      </div>
    </div>
  );
}
