"use client";

// The page before this one (in this tab), so a reader's "back to manga" can step back through
// history when that's where you came from, instead of pushing the manga page again and leaving
// browser Back to bounce you into the chapter.

import type { useRouter } from "next/navigation";

const PREV = "as:nav-prev";
const CUR = "as:nav-cur";

/** Call on every route change (the Header does). */
export function recordPath(path: string) {
  try {
    const cur = sessionStorage.getItem(CUR);
    if (cur === path) return;
    if (cur) sessionStorage.setItem(PREV, cur);
    sessionStorage.setItem(CUR, path);
  } catch {
    /* storage unavailable */
  }
}

function previousPath(): string | null {
  try {
    return sessionStorage.getItem(PREV);
  } catch {
    return null;
  }
}

/** Leave a chapter for its manga page: go back if we came from it, else replace the chapter with it. */
export function backToManga(router: ReturnType<typeof useRouter>, mangaId: number | string) {
  const href = `/manga/${mangaId}`;
  if (previousPath() === href) router.back();
  else router.replace(href);
}
