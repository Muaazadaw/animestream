"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  prettyEnum,
  statusDot,
  titleOf,
  type LatestEpisode,
} from "@/lib/anilist";
import { openListEditor } from "@/lib/list-editor";
import { getLists, STORAGE_EVENT } from "@/lib/storage";
import { usePrefs } from "@/lib/use-prefs";
import type { ListStatus } from "@/lib/state";
import { listStatuses } from "./ListStatusButton";
import { Icon } from "./Menu";
import { useGlide } from "./Motion";

const STATUS = listStatuses(false);

/** About how many cards a page holds; the exact number is whole rows of however many columns the grid has. */
const PER_PAGE = 28;
const MAX_PAGES = 5;

function ago(airingAt: number) {
  const s = Date.now() / 1000 - airingAt;
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

/** Episodes that aired in the last few days, newest first, paged. */
export default function LatestEpisodes({ items: subItems, dubItems }: { items: LatestEpisode[]; dubItems?: LatestEpisode[] }) {
  const [page, setPage] = useState(0);
  // Sub or Dub: starts as the default from Settings (Sub unless changed there). The pill only changes this view,
  // it never rewrites that default; the episodes opened from here play in what's shown.
  const defaultAudio = usePrefs()?.audio ?? "sub";
  const [picked, setPicked] = useState<"sub" | "dub" | null>(null);
  const audio = picked ?? defaultAudio;
  const audioPill = useGlide<HTMLDivElement>(audio);
  // Dub shows the dub release schedule (real dub times); without one, the same list as Sub.
  const noDub = audio === "dub" && !dubItems?.length;
  const all = audio === "dub" && !noDub ? dubItems! : subItems;
  // "1h ago" depends on the viewer's clock; render it after mount to avoid hydration mismatches.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  // Each listed show's status, for the card's corner (a clock for Planning, a tick for Completed…).
  const [listed, setListed] = useState<Map<number, ListStatus>>(new Map());
  useEffect(() => {
    const sync = () => setListed(new Map(Object.values(getLists()).map((e) => [Number(e.id), e.status] as const)));
    sync();
    window.addEventListener(STORAGE_EVENT, sync);
    return () => window.removeEventListener(STORAGE_EVENT, sync);
  }, []);

  // How many columns the grid has right now (it depends on the screen and the side column), so a page is
  // whole rows and the last row is never left half empty.
  const grid = useRef<HTMLDivElement>(null);
  const [cols, setCols] = useState(7);
  useEffect(() => {
    const el = grid.current;
    if (!el) return;
    const measure = () => setCols(Math.max(1, getComputedStyle(el).gridTemplateColumns.split(" ").filter(Boolean).length));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const perPage = cols * Math.max(4, Math.round(PER_PAGE / cols));
  // Both lists stop at 5 pages.
  const items = all.slice(0, perPage * MAX_PAGES);
  const pages = Math.max(1, Math.ceil(items.length / perPage));
  // The last page shows the final full page's worth (it overlaps the one before) rather than a short row.
  // Switching Sub/Dub can leave the page past the end of the shorter list.
  const cur = Math.min(page, pages - 1);
  const start = Math.min(cur * perPage, Math.max(0, items.length - perPage));
  const slice = items.slice(start, start + perPage);
  const shown = slice.length >= perPage ? slice : slice.slice(0, Math.floor(slice.length / cols) * cols || slice.length);

  return (
    <section className="latest">
      <div className="row__head">
        <h2>Latest Episodes</h2>
        <div className="row__tools">
        <div className="audio-pill glide" role="group" aria-label="Audio" ref={audioPill}>
          {(["sub", "dub"] as const).map((a) => (
            <button key={a} type="button" className={audio === a ? "is-on" : ""} aria-pressed={audio === a} onClick={() => setPicked(a)}>
              {a === "sub" ? "Sub" : "Dub"}
            </button>
          ))}
        </div>
        {pages > 1 ? (
          <div className="pager-pill">
            <button
              disabled={cur === 0}
              onClick={() => setPage(cur - 1)}
              aria-label="Previous page"
            >
              <Icon name="prev" size={14} />
            </button>
            <span>
              {cur + 1}/{pages}
            </span>
            <button
              disabled={cur >= pages - 1}
              onClick={() => setPage(cur + 1)}
              aria-label="Next page"
            >
              <Icon name="next" size={14} />
            </button>
          </div>
        ) : null}
        </div>
      </div>
      {noDub ? <p className="muted">Dub release times aren&apos;t available right now, so this is the sub schedule.</p> : null}
      <div className="latest__grid" ref={grid}>
        {shown.map(({ media: m, episode, airingAt }) => {
          const status = STATUS.find((st) => st.id === listed.get(m.id));
          return (
            <Link
              key={m.id}
              href={`/watch/${m.id}?ep=${episode}${audio === "dub" ? "&audio=dub" : ""}`}
              className="pcard"
              prefetch={false}
            >
              <span className="pcard__img">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={m.coverImage.large ?? undefined}
                  alt=""
                  loading="lazy"
                />
                <span className="pcard__play">
                  <Icon name="play" size={22} />
                </span>
                {/* Inside the card's link: the click mustn't also open the episode. */}
                <button
                  type="button"
                  className={`pcard__add ${status ? `is-on lst--${status.id.toLowerCase()}` : ""}`}
                  aria-label={status ? `${status.label}: edit list entry` : "Add to My List"}
                  title={status ? `${status.label}: edit` : "Add to My List"}
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    // The list editor: status, progress, score, dates…
                    openListEditor({
                      id: m.id,
                      title: titleOf(m.title),
                      cover: m.coverImage.large,
                      banner: m.bannerImage,
                      format: m.format,
                      episodes: m.episodes,
                    });
                  }}
                >
                  <Icon name={status?.icon ?? "plus"} size={15} />
                </button>
                <span className="pcard__ep">EP {episode}</span>
                <span className="pcard__ago">
                  {mounted ? ago(airingAt) : ""}
                </span>
              </span>
              <span className="chips">
                <span>
                  <Icon name="cc" size={11} /> {episode}
                </span>
                {m.format ? <span>{prettyEnum(m.format)}</span> : null}
                {m.seasonYear ? <span>{m.seasonYear}</span> : null}
              </span>
              <span className="pcard__title">
                <i className={`dot ${statusDot(m.status)}`} />
                {titleOf(m.title)}
              </span>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
