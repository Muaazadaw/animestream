import Link from "next/link";
import { formatLabel, mediaHref, titleOf, type MediaCard } from "@/lib/anilist";

export default function AnimeCard({ anime, badge }: { anime: MediaCard; badge?: string }) {
  const title = titleOf(anime.title);
  const manga = anime.type === "MANGA";
  const eps = anime.nextAiringEpisode ? anime.nextAiringEpisode.episode - 1 : anime.episodes;
  const count = manga ? (anime.chapters ? `${anime.chapters} ch` : null) : eps ? `${eps} eps` : null;
  return (
    <Link href={mediaHref(anime)} className="card" title={title} prefetch={false}>
      <div className="card__img" style={{ background: anime.coverImage.color ?? "var(--bg-3)" }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={anime.coverImage.extraLarge ?? anime.coverImage.large ?? undefined}
          // AniList's large cover is 230 px wide, extraLarge 460: a card is ~130–310 px, so ordinary screens take
          // the small one and only sharp (2x) screens the big one.
          srcSet={anime.coverImage.large && anime.coverImage.extraLarge ? `${anime.coverImage.large} 230w, ${anime.coverImage.extraLarge} 460w` : undefined}
          sizes="(max-width: 640px) 34vw, 210px"
          alt=""
          loading="lazy"
        />
        {anime.averageScore ? <span className="card__score">★ {(anime.averageScore / 10).toFixed(1)}</span> : null}
        {badge ? <span className="card__badge">{badge}</span> : null}
        <span className="card__play" aria-hidden>
          <svg viewBox="0 0 24 24" width="28" height="28" fill="currentColor">
            <path d="M8 5v14l11-7z" />
          </svg>
        </span>
      </div>
      <div className="card__title">{title}</div>
      <div className="card__meta">
        {[formatLabel(anime), count, anime.seasonYear].filter(Boolean).join(" · ")}
      </div>
    </Link>
  );
}
