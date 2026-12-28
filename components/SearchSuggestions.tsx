"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { browserSuggestions } from "@/lib/anilist-browser";
import { formatLabel, prettyEnum } from "@/lib/anilist";
import type { Suggestion } from "@/lib/manga/external";
import { nameKey } from "@/lib/manga/text";
import Cover from "./Cover";

// Results by type and search text, so typing back over a word doesn't ask again.
const cache = new Map<string, Suggestion[]>();
/** Rows in the list. */
const ROWS = 8;

/** The details line: "TV · 2008 · 13 ep · ★ 8.0 · Finished" (chapters for manga). */
function meta(h: Suggestion) {
  const manga = h.type === "MANGA";
  const count = manga ? h.chapters : h.episodes;
  return [
    manga ? formatLabel(h) || "Manga" : prettyEnum(h.format),
    h.year,
    count ? `${count} ${manga ? "ch" : "ep"}` : null,
    h.score ? `★ ${(h.score / 10).toFixed(1)}` : null,
    h.status ? prettyEnum(h.status === "RELEASING" ? (manga ? "PUBLISHING" : "AIRING") : h.status) : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Anime (or, in manga mode, manga) matching the search box, most popular first, shown under it while it has focus. */
export default function SearchSuggestions({ q, manga, onPick }: { q: string; manga: boolean; onPick: () => void }) {
  const term = q.trim().toLowerCase();
  const type = manga ? "manga" : "anime";
  const key = `${type}:${term}`;
  const [hits, setHits] = useState<Suggestion[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
    if (term.length < 2) return setHits(null);
    const known = cache.get(key);
    if (known) return setHits(known);
    setHits(null);
    // Wait for a pause in typing before asking.
    const ctrl = new AbortController();
    let cancelled = false;
    const t = setTimeout(async () => {
      const ask = async (more: Record<string, string>) => {
        const r = await fetch(`/api/search?${new URLSearchParams({ q: term, ...more })}`, { signal: ctrl.signal });
        if (!r.ok) throw new Error(String(r.status));
        return ((await r.json()) as { results?: Suggestion[] }).results ?? [];
      };
      // Ask AniList from this browser first: each visitor has their own allowance, while the
      // server's one proxy IP is shared by everyone and often busy. The site's API is the
      // fallback for networks that can't reach AniList directly (and can answer from cache).
      const own = await browserSuggestions(term, type)
        .catch(() => ask({ type }))
        .catch(() => null);
      if (cancelled) return;
      let found: Suggestion[] = own ?? [];
      let whole = !!own;
      // Room left: AniList doesn't have every manga, so the other sources fill it up a moment later.
      if (manga && found.length < ROWS) {
        if (found.length) setHits(found);
        const other = await ask({ other: "1" }).catch(() => null);
        if (cancelled) return;
        whole &&= !!other;
        const name = (h: Suggestion) => nameKey(h.title, h.format === "NOVEL");
        const shown = new Set(found.flatMap((h) => [h.id, name(h)]));
        found = [...found, ...(other ?? []).filter((h) => !shown.has(h.id) && !shown.has(name(h)))].slice(0, ROWS);
      }
      // A failed search (e.g. AniList busy) isn't "nothing found", and isn't remembered.
      if (whole) cache.set(key, found);
      setFailed(!whole);
      setHits(found);
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(t);
      ctrl.abort();
    };
  }, [term, type, key, manga]);

  if (term.length < 2 || !hits) return null;

  return (
    // Pressing a result mustn't move focus off the search box first: the list only shows while
    // the box has focus, and on phones it would vanish before the tap reaches the link.
    <div className="ssug" role="listbox" onMouseDown={(e) => e.preventDefault()}>
      {hits.length === 0 ? (
        <p className="ssug__empty">
          {failed ? "Search isn't available right now. Try again in a moment." : `No ${type} called “${q.trim()}”.${type === "manga" ? " Press Enter to search every source." : ""}`}
        </p>
      ) : null}
      {hits.map((h) => (
        <Link key={h.id} href={h.type === "MANGA" ? `/manga/${h.id}` : `/anime/${h.id}`} className="ssug__item" role="option" onClick={onPick}>
          <Cover src={h.cover} title={h.title} blankClassName="ssug__cover" />
          <span className="ssug__text">
            <strong>{h.title}</strong>
            <span>{meta(h)}</span>
          </span>
        </Link>
      ))}
      {hits.length > 0 ? (
        <Link
          href={`/search?${new URLSearchParams({ ...(manga ? { type: "manga" } : {}), q: q.trim() })}`}
          className="ssug__all"
          onClick={onPick}
        >
          View all results for “{q.trim()}”
        </Link>
      ) : null}
    </div>
  );
}
