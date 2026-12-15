"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";

// A cover that knows what to do when its picture won't load. Scraped sources sometimes list a
// title whose thumbnail is missing from their own CDN (MangaBuddy UK is full of these: the file
// 404s even on the source site, which shows its default image there). Instead of leaving an empty
// black card, a failed cover becomes a coloured poster with the title's initials. Covers that only
// load with a source Referer are first retried through this site's own image routes — the same
// second chance components/ImageRescue gives every other cover on the page.

const ANILIST = /^(s4\.anilist\.co|image\.tmdb\.org)$/i;
const MANGA = /(^|\.)(?:sags2mobile|compsci88)\.com$/i;

/** The same picture asked for through this site's server, or null when there's no route for it. */
function retryUrl(src: string): string | null {
  let url: URL;
  try {
    url = new URL(src, location.href);
  } catch {
    return null;
  }
  if (url.origin === location.origin) return null;
  if (ANILIST.test(url.hostname)) return `/api/cover?u=${encodeURIComponent(url.href)}`;
  if (MANGA.test(url.hostname)) return `/api/manga/image?u=${encodeURIComponent(url.href)}`;
  if (/(^|\.)mangakatana\.com$/i.test(url.hostname) && url.pathname.startsWith("/imgs/")) {
    return `/api/manga/image?u=${encodeURIComponent(url.href)}`;
  }
  return null;
}

/** One or two letters for the poster: "Bon au revoir" → "BA". */
function initials(title: string): string {
  const words = title
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  return (
    words
      .slice(0, 2)
      .map((w) => w[0])
      .join("")
      .toUpperCase() || "?"
  );
}

/** A stable hue per title, so a title keeps the same coloured poster as the feed changes. */
function hue(title: string): number {
  let h = 0;
  for (let i = 0; i < title.length; i++) h = (h * 31 + title.charCodeAt(i)) % 360;
  return h;
}

export default function Cover({
  src,
  title,
  className,
  blankClassName,
  srcSet,
  sizes,
  priority = false,
}: {
  src?: string | null;
  title: string;
  className?: string;
  blankClassName?: string;
  /** AniList's 230 and 460 px covers, like components/AnimeCard uses on the anime rows. */
  srcSet?: string;
  sizes?: string;
  /** Above-the-fold posters load at once and ahead of the lazy ones below them. */
  priority?: boolean;
}) {
  const [current, setCurrent] = useState(src ?? null);
  const [failed, setFailed] = useState(!src);
  const ref = useRef<HTMLImageElement>(null);
  useEffect(() => {
    setCurrent(src ?? null);
    setFailed(!src);
  }, [src]);

  /** Give up on the picture: read it through this site's server once, then show the poster. */
  const miss = () => {
    const next = current ? retryUrl(current) : null;
    if (next && next !== current) setCurrent(next);
    else setFailed(true);
  };
  // A picture that failed before this hydrated never fires "error": check once on mount.
  useEffect(() => {
    const img = ref.current;
    if (!img || !src || img.naturalWidth > 0 || !img.complete) return;
    const next = retryUrl(src);
    if (next) setCurrent(next);
    else setFailed(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!current || failed) {
    return (
      <span
        className={`cover-blank ${className ?? ""} ${blankClassName ?? ""}`}
        style={{ "--h": hue(title) } as CSSProperties}
        aria-hidden="true"
      >
        {initials(title)}
      </span>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      ref={ref}
      className={className}
      src={current}
      srcSet={current === src ? srcSet : undefined}
      sizes={sizes}
      alt=""
      loading={priority ? "eager" : "lazy"}
      // Off-screen posters must not compete with the visible ones for the browser's connections.
      fetchPriority={priority ? "high" : "low"}
      decoding="async"
      onError={(e) => {
        // ImageRescue listens for the same errors page-wide; handle this cover here first.
        e.currentTarget.dataset.rescued = "1";
        miss();
      }}
    />
  );
}
