"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { getHistory, getLists, getPrefs, onPrefsChange, setPrefs, STORAGE_EVENT } from "@/lib/storage";
import { Icon } from "./Menu";

export type StripEpisode = { number: number; title: string | null; image: string | null; date: string | null; length?: number | null };

/**
 * The anime page's row of episode stills, newest first. Episodes past what the viewer has
 * reached (their list progress or last watched episode) have their still blurred and their
 * title hidden while Settings → Hide spoilers is on; the eye button flips that setting, the
 * same one the watch page uses.
 */
export default function EpisodeStrip({ animeId, duration, episodes }: { animeId: number; duration: number | null; episodes: StripEpisode[] }) {
  const ref = useRef<HTMLDivElement>(null);
  // Until mounted nothing is known about the viewer, so everything starts hidden (no flash of spoilers).
  const [hide, setHide] = useState(true);
  const [reached, setReached] = useState(0);

  useEffect(() => {
    const sync = () => {
      setHide(getPrefs().hideSpoilers);
      const watched = getHistory().find((h) => h.id === animeId)?.episode ?? 0;
      setReached(Math.max(watched, getLists()[animeId]?.progress ?? 0));
    };
    sync();
    window.addEventListener(STORAGE_EVENT, sync);
    const off = onPrefsChange(sync);
    return () => {
      window.removeEventListener(STORAGE_EVENT, sync);
      off();
    };
  }, [animeId]);

  const scroll = (dir: number) => ref.current?.scrollBy({ left: dir * ref.current.clientWidth * 0.85, behavior: "smooth" });

  return (
    <section className="row">
      <div className="row__head">
        <h2>Episodes</h2>
        <div className="row__tools">
          <button
            className={`icon-btn ${hide ? "is-on" : ""}`}
            onClick={() => setPrefs({ hideSpoilers: !hide })}
            title={hide ? "Show spoilers" : "Hide spoilers"}
            aria-label={hide ? "Show spoilers" : "Hide spoilers"}
          >
            <Icon name={hide ? "eyeOff" : "eye"} size={15} />
          </button>
          <Link href={`/watch/${animeId}`} className="row__more">
            View all
          </Link>
          <button className="icon-btn" onClick={() => scroll(-1)} aria-label="Scroll left">
            ‹
          </button>
          <button className="icon-btn" onClick={() => scroll(1)} aria-label="Scroll right">
            ›
          </button>
        </div>
      </div>
      <div className="row__track" ref={ref}>
        {episodes.map((e) => {
          const spoiler = hide && e.number > reached;
          return (
            <Link key={e.number} href={`/watch/${animeId}?ep=${e.number}`} className="card card--wide epcard" prefetch={false}>
              <div className={`card__img card__img--wide ${spoiler ? "is-hidden" : ""}`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {e.image ? <img src={e.image} alt="" loading="lazy" /> : <span className="epcard__blank">{e.number}</span>}
                {spoiler && e.image ? <span className="epc__spoiler">Hidden spoiler</span> : null}
                <span className="epcard__pill epcard__pill--ep">EP {e.number}</span>
                {(e.length ?? duration) ? <span className="epcard__pill epcard__pill--len">{e.length ?? duration}m</span> : null}
              </div>
              <div className="card__title">{spoiler || !e.title ? `Episode ${e.number}` : e.title}</div>
              {e.date ? <div className="card__meta">{e.date}</div> : null}
            </Link>
          );
        })}
      </div>
    </section>
  );
}
