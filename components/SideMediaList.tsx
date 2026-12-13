"use client";

import { useState } from "react";
import Link from "next/link";
import { formatLabel, statusDot } from "@/lib/anilist";
import { Icon } from "./Menu";

export type SideMedia = {
  id: number;
  title: string;
  cover: string | null;
  banner: string | null;
  format: string | null;
  status: string | null;
  year: number | null;
  episodes: number | null;
  /** 0–100 */
  score: number | null;
  /** "Side story", "Spin off"… for related entries. */
  relation?: string | null;
};

/** A titled sidebar list of shows (Related, Recommendations) with cover, meta and a faded banner. */
export default function SideMediaList({ title, items }: { title: string; items: SideMedia[] }) {
  if (items.length === 0) return null;
  return (
    <section className="sidelist">
      <h2>
        <Icon name="next" size={14} /> {title}
      </h2>
      <SideItems items={items} />
    </section>
  );
}

/** Two lists in one panel, switched by tabs (Recommendations / Related). Tabs with nothing in them are left out. */
export function SideTabs({ tabs }: { tabs: { title: string; items: SideMedia[] }[] }) {
  const shown = tabs.filter((t) => t.items.length > 0);
  const [at, setAt] = useState(0);
  if (shown.length === 0) return null;
  const tab = shown[Math.min(at, shown.length - 1)];
  return (
    <section className="sidelist">
      <div className="sidetabs" role="tablist">
        {shown.map((t) => (
          <button key={t.title} role="tab" aria-selected={t === tab} className={t === tab ? "is-active" : ""} onClick={() => setAt(shown.indexOf(t))}>
            {t.title}
            <span>{t.items.length}</span>
          </button>
        ))}
      </div>
      <SideItems items={tab.items} />
    </section>
  );
}

function SideItems({ items }: { items: SideMedia[] }) {
  return (
    <>
      <div className="sidelist__items">
        {items.map((m) => (
          <Link key={m.id} href={`/anime/${m.id}`} className="sidelist__item" prefetch={false}>
            {m.banner ? <span className="sidelist__bg" style={{ backgroundImage: `url(${m.banner})` }} /> : null}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={m.cover ?? undefined} alt="" loading="lazy" />
            <span className="sidelist__body">
              <span className="sidelist__title">
                <i className={`dot ${statusDot(m.status)}`} />
                {m.title}
              </span>
              <span className="sidelist__meta">
                {m.relation ? <em>{m.relation}</em> : null}
                {m.format ? <span>{formatLabel(m)}</span> : null}
                {m.year ? <span>{m.year}</span> : null}
                {m.episodes ? (
                  <span>
                    <Icon name="cc" size={11} /> {m.episodes}
                  </span>
                ) : null}
                {m.score ? <span>★ {m.score}</span> : null}
              </span>
            </span>
          </Link>
        ))}
      </div>
    </>
  );
}
