import Link from "next/link";
import type { ReactNode } from "react";
import { prettyEnum } from "@/lib/anilist";
import { Icon } from "./Menu";

// The parts a manga's page shares with an anime's, for titles on AniList and for ones read straight from a source.

/** What else a title is called: not its title again in other capitals ("ONE PIECE"), nor names in scripts the site's font doesn't have (Cyrillic, Hebrew, Arabic). */
export const otherNames = (title: string, names: (string | null | undefined)[]) =>
  names.filter((n, i, all): n is string => {
    const same = (o?: string | null) => o?.toLowerCase() === n?.toLowerCase();
    return !!n && !same(title) && all.findIndex(same) === i && !/[\u0400-\u04FF\u0590-\u06FF]/.test(n);
  });

type MetaProps = { status: string | null; format: string; year: string | number | null; score?: number | null };

/** "Finished · Manhwa · 2018 · ★ 8.3" under the title. */
export function MangaMeta({ status, format, year, score }: MetaProps) {
  return (
    <div className="dmeta">
      {status ? <span className={`dmeta__status dmeta__status--${status.toLowerCase()}`}>{prettyEnum(status)}</span> : null}
      <span>
        <Icon name="book" size={14} /> {format}
      </span>
      {year ? (
        <span>
          <Icon name="calendar" size={14} /> {year}
        </span>
      ) : null}
      {score ? <span>★ {(score / 10).toFixed(1)}</span> : null}
    </div>
  );
}

type AboutProps = {
  rows: [string, string | number | null][];
  genres: string[];
  /** Genres open the search; a source's own words for them don't match it. */
  linked?: boolean;
  /** The tags and the links to other sites. */
  children: ReactNode;
};

/** "About this manga", beside the chapters (under them on phones). */
export default function MangaAbout({ rows, genres, linked = false, children }: AboutProps) {
  return (
    <section className="dabout__facts">
      <h2>About this manga</h2>
      <div className="dabout__card about">
        <dl className="about__rows">
          {rows
            .filter(([, v]) => v !== null && v !== "")
            .map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
        </dl>
        {genres.length ? (
          <>
            <h3 className="detail__h">Genres</h3>
            <div className="hero__genres">
              {genres.map((g) =>
                linked ? (
                  <Link key={g} className="chip" href={`/search?type=manga&genres=${encodeURIComponent(g)}`}>
                    {g}
                  </Link>
                ) : (
                  <span key={g} className="chip">
                    {g}
                  </span>
                ),
              )}
            </div>
          </>
        ) : null}
        {children}
      </div>
    </section>
  );
}
