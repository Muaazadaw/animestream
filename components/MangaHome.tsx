"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { formatLabel, statusDot, titleOf, type MediaCard } from "@/lib/anilist";
import { getLists, STORAGE_EVENT, type ListEntry } from "@/lib/storage";
import type { FeedCard } from "@/lib/manga/mangabuddy";
import { isManga } from "@/lib/state";
import Cover from "./Cover";
import { Icon } from "./Menu";

function ago(iso: string) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

/** A poster card for manga: cover, a badge in each bottom corner, chips and title. */
function MangaPoster({
  m,
  href,
  left,
  right,
}: {
  m: Pick<MediaCard, "id" | "title" | "coverImage" | "format" | "status" | "chapters" | "seasonYear" | "averageScore">;
  href: string;
  left?: string | null;
  right?: string | null;
}) {
  return (
    <Link href={href} className="pcard">
      <span className="pcard__img">
        <Cover src={m.coverImage.large} title={titleOf(m.title)} />
        <span className="mcard__type">{formatLabel(m) || "Manga"}</span>
        {left ? <span className="pcard__ep">{left}</span> : null}
        {right ? <span className="pcard__ago">{right}</span> : null}
      </span>
      <span className="pcard__title">
        <i className={`dot ${statusDot(m.status)}`} />
        {titleOf(m.title)}
      </span>
    </Link>
  );
}

// Manga taken off Continue Reading (×), with when: one shows again once it's read after that.
// Only this row; the list itself is left alone.
const HIDDEN_KEY = "as:reading-hidden";

function hiddenReading(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? "{}");
  } catch {
    return {};
  }
}

function hideReading(id: ListEntry["id"]) {
  const next = { ...hiddenReading(), [id]: Date.now() };
  try {
    localStorage.setItem(HIDDEN_KEY, JSON.stringify(next));
  } catch {
    /* storage unavailable */
  }
  window.dispatchEvent(new Event(STORAGE_EVENT));
}

/** Manga in your list that you're reading, with your place in each. */
export function ContinueReading() {
  const [items, setItems] = useState<ListEntry[]>([]);
  useEffect(() => {
    const sync = () => {
      const hidden = hiddenReading();
      setItems(
        Object.values(getLists())
          .filter((l) => isManga(l) && (l.status === "CURRENT" || l.status === "REPEATING"))
          .filter((l) => !(hidden[l.id] && l.updatedAt <= hidden[l.id]))
          .sort((a, b) => b.updatedAt - a.updatedAt)
          .slice(0, 18),
      );
    };
    sync();
    window.addEventListener(STORAGE_EVENT, sync);
    return () => window.removeEventListener(STORAGE_EVENT, sync);
  }, []);
  if (items.length === 0) return null;
  return (
    <section className="mshelf">
      <div className="row__head">
        <div className="mshelf__title">
          <h2>Continue Reading</h2>
          <span>From your list</span>
        </div>
        <Link href="/library" className="row__more">
          My List
        </Link>
      </div>
      <div className="mshelf__track">
        {items.map((l) => (
          <Link key={l.id} href={`/manga/${l.id}`} className="pcard">
            <span className="pcard__img">
              <Cover src={l.cover} title={l.title} />
              <span className="pcard__ep">
                Ch. {l.progress}
                {l.chapters ? ` / ${l.chapters}` : ""}
              </span>
              {l.chapters ? (
                <span className="progress">
                  <span style={{ width: `${Math.min(100, (l.progress / l.chapters) * 100)}%` }} />
                </span>
              ) : null}
              {/* Inside the card's link: the click mustn't also open the manga. */}
              <button
                type="button"
                className="pcard__x"
                aria-label={`Remove ${l.title} from Continue Reading`}
                title="Remove"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  hideReading(l.id);
                }}
              >
                <Icon name="close" size={14} />
              </button>
            </span>
            <span className="pcard__title">{l.title}</span>
          </Link>
        ))}
      </div>
    </section>
  );
}

/** One shelf with tabs (Trending / Popular / Top rated / Manhwa). */
export function TabbedShelf({ tabs }: { tabs: { id: string; label: string; items: MediaCard[] }[] }) {
  const [tab, setTab] = useState(tabs[0]?.id);
  const current = tabs.find((t) => t.id === tab) ?? tabs[0];
  return (
    <section className="mshelf">
      <div className="row__head">
        <div className="mshelf__title">
          <h2>{current.label}</h2>
          <span>Right now on AniList</span>
        </div>
        <div className="mtabs">
          {tabs.map((t) => (
            <button key={t.id} className={t.id === current.id ? "is-active" : ""} onClick={() => setTab(t.id)}>
              {t.label}
            </button>
          ))}
        </div>
      </div>
      <div className="mshelf__track">
        {current.items.map((m) => (
          <MangaPoster
            key={m.id}
            m={m}
            href={`/manga/${m.id}`}
            left={m.chapters ? `${m.chapters} ch` : m.status === "RELEASING" ? "Ongoing" : null}
            right={m.averageScore ? `★ ${(m.averageScore / 10).toFixed(1)}` : null}
          />
        ))}
      </div>
    </section>
  );
}

const PER_PAGE = 21;

/** A poster for the home shelves: cover, type badge, bottom badges and title. */
function FeedPoster({ c, right }: { c: FeedCard; right?: string | null }) {
  return (
    <Link href={c.href} className="pcard">
      <span className="pcard__img">
        <Cover src={c.cover} title={c.title} />
        <span className="mcard__type">{c.type}</span>
        {c.left ? <span className="pcard__ep">{c.left}</span> : null}
        {(right ?? c.right) ? <span className="pcard__ago">{right ?? c.right}</span> : null}
      </span>
      <span className="pcard__title">{c.title}</span>
    </Link>
  );
}

const PERIODS = [
  { id: "day", label: "Day" },
  { id: "week", label: "Week" },
  { id: "month", label: "Month" },
] as const;

/** Trending for the day, week or month, scrolled with the arrows. */
export function TrendingShelf({ periods }: { periods: Record<(typeof PERIODS)[number]["id"], FeedCard[]> }) {
  const [period, setPeriod] = useState<(typeof PERIODS)[number]["id"]>("day");
  const track = useRef<HTMLDivElement>(null);
  // Which sides still have posters off screen: the arrows grey out at the ends and the edges fade where a poster is cut.
  const [edge, setEdge] = useState({ start: true, end: false });
  const measure = () => {
    const el = track.current;
    if (el) setEdge({ start: el.scrollLeft < 4, end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 4 });
  };
  // A page is a whole number of posters, so each stop lines a poster up at the left edge.
  const scroll = (dir: 1 | -1) => {
    const el = track.current;
    const [a, b] = [el?.children[0] as HTMLElement | undefined, el?.children[1] as HTMLElement | undefined];
    if (!el || !a || !b) return;
    const pitch = b.offsetLeft - a.offsetLeft;
    el.scrollBy({ left: dir * Math.max(1, Math.floor(el.clientWidth / pitch)) * pitch, behavior: "smooth" });
  };
  useEffect(() => {
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [period]);
  useEffect(() => {
    track.current?.scrollTo({ left: 0 });
  }, [period]);
  return (
    <section className="mshelf">
      <div className="row__head">
        <div className="mshelf__title">
          <h2>Trending</h2>
          <span>Trending now</span>
        </div>
        <div className="row__tools">
          <div className="mtabs">
            {PERIODS.map((p) => (
              <button key={p.id} className={p.id === period ? "is-active" : ""} onClick={() => setPeriod(p.id)}>
                {p.label}
              </button>
            ))}
          </div>
          <div className="pager-pill">
            <button onClick={() => scroll(-1)} aria-label="Scroll back" disabled={edge.start}>
              <Icon name="prev" size={14} />
            </button>
            <button onClick={() => scroll(1)} aria-label="Scroll on" disabled={edge.end}>
              <Icon name="next" size={14} />
            </button>
          </div>
        </div>
      </div>
      <div className="mshelf__track" ref={track} onScroll={measure} data-start={edge.start} data-end={edge.end}>
        {periods[period].map((c) => (
          <FeedPoster key={c.key} c={c} />
        ))}
      </div>
    </section>
  );
}

const TYPES = ["All", "Manga", "Manhwa", "Manhua", "Novel"];
const VIEW_KEY = "as:latest-view";

/** Latest Updates: newest chapters, or the hottest ones; by type; as posters or a list. */
export function LatestUpdates({ fresh, hot }: { fresh: FeedCard[]; hot: FeedCard[] }) {
  const [mode, setMode] = useState<"new" | "hot">("new");
  const [type, setType] = useState("All");
  const [view, setView] = useState<"grid" | "list">("grid");
  const [page, setPage] = useState(0);
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
    try {
      if (localStorage.getItem(VIEW_KEY) === "list") setView("list");
    } catch {}
  }, []);
  useEffect(() => setPage(0), [mode, type]);
  const pick = (v: "grid" | "list") => {
    setView(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {}
  };

  const items = (mode === "new" ? fresh : hot).filter((c) => (type === "All" ? c.type !== "Novel" : c.type === type));
  const pages = Math.max(1, Math.ceil(items.length / PER_PAGE));
  const shown = items.slice(page * PER_PAGE, page * PER_PAGE + PER_PAGE);
  const when = (c: FeedCard) => (c.at ? (mounted ? ago(c.at) : "") : c.right);

  return (
    <section className="latest">
      <div className="row__head">
        <div className="mshelf__title">
          <h2>Latest Updates</h2>
          <span>{mode === "new" ? "Fresh chapters" : "Most read today"}</span>
        </div>
        <div className="row__tools lupd__tools">
          <div className="mtabs">
            <button className={mode === "hot" ? "is-active" : ""} onClick={() => setMode("hot")}>
              Hot
            </button>
            <button className={mode === "new" ? "is-active" : ""} onClick={() => setMode("new")}>
              New
            </button>
          </div>
          <label className="lupd__type">
            <span>Type</span>
            <select className="select" value={type} onChange={(e) => setType(e.target.value)} aria-label="Type">
              {TYPES.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
          <div className="mtabs">
            <button className={view === "grid" ? "is-active" : ""} onClick={() => pick("grid")} aria-label="Posters" title="Posters">
              <Icon name="grid" size={15} />
            </button>
            <button className={view === "list" ? "is-active" : ""} onClick={() => pick("list")} aria-label="List" title="List">
              <Icon name="list" size={15} />
            </button>
          </div>
          {pages > 1 ? (
            <div className="pager-pill">
              <button disabled={page === 0} onClick={() => setPage(page - 1)} aria-label="Previous page">
                <Icon name="prev" size={14} />
              </button>
              <span>
                {page + 1}/{pages}
              </span>
              <button disabled={page >= pages - 1} onClick={() => setPage(page + 1)} aria-label="Next page">
                <Icon name="next" size={14} />
              </button>
            </div>
          ) : null}
        </div>
      </div>
      {items.length === 0 ? (
        <p className="empty">{mode === "new" ? "Couldn't load the latest chapters right now." : `No hot ${type === "All" ? "chapters" : type.toLowerCase()} right now.`}</p>
      ) : view === "grid" ? (
        <div className="latest__grid">
          {shown.map((c) => (
            <FeedPoster key={c.key} c={c} right={when(c)} />
          ))}
        </div>
      ) : (
        <div className="lupd__list">
          {shown.map((c) => (
            <Link key={c.key} href={c.href} className="lupd__row">
              <Cover src={c.cover} title={c.title} />
              <span className="lupd__body">
                <span className="lupd__type-chip">{c.type}</span>
                <strong>{c.title}</strong>
                <span className="lupd__meta">
                  {c.left ? (
                    <span>
                      <Icon name="book" size={13} /> {c.left}
                    </span>
                  ) : (
                    <span />
                  )}
                  <span>{when(c)}</span>
                </span>
              </span>
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}
