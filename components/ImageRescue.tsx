"use client";

import { useEffect } from "react";

// A cover, banner or logo that fails to load straight from AniList / TMDB is asked for again once,
// through this site's own /api/cover route (which fetches it server-side), so a flaky or filtered
// connection to their image servers doesn't leave the page full of broken pictures.
// Listens at the document, so every <img> on every page is covered without touching each one.

const HOSTS = new Set(["s4.anilist.co", "image.tmdb.org", "artworks.thetvdb.com"]);
// Manga sources' covers: the same retry, through the manga image route (it sends their Referer).
const MANGA_HOST = /(^|\.)(?:sags2mobile|compsci88|mangakatana)\.com$/i;

export default function ImageRescue() {
  useEffect(() => {
    const onError = (e: Event) => {
      const img = e.target;
      if (!(img instanceof HTMLImageElement) || img.dataset.rescued) return;
      let url: URL;
      try {
        url = new URL(img.currentSrc || img.src);
      } catch {
        return;
      }
      // This site's own cached copy failed: ask AniList / TMDB directly instead (the reverse of
      // the rescue below), so the card still gets its picture when the server route can't.
      if (url.origin === location.origin) {
        if (url.pathname !== "/api/cover") return;
        const original = url.searchParams.get("u");
        if (!original) return;
        img.dataset.rescued = "1";
        img.removeAttribute("srcset");
        img.removeAttribute("sizes");
        img.src = original;
        return;
      }
      const manga = MANGA_HOST.test(url.hostname);
      if (!HOSTS.has(url.hostname) && !manga) return;
      img.dataset.rescued = "1";
      // A responsive image (srcset) would pick the same failing address again.
      img.removeAttribute("srcset");
      img.removeAttribute("sizes");
      img.src = `${manga ? "/api/manga/image" : "/api/cover"}?u=${encodeURIComponent(url.href)}`;
    };
    // Image errors don't bubble, but they can be caught on the way down.
    document.addEventListener("error", onError, true);
    // Pictures that already failed before this ran (the page was on screen before it hydrated).
    for (const img of document.images) if (img.complete && img.naturalWidth === 0 && img.src) onError({ target: img } as unknown as Event);
    return () => document.removeEventListener("error", onError, true);
  }, []);
  return null;
}
