"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { formatLabel, prettyEnum, type QuickHit } from "@/lib/anilist";

// Results by type and search text, so typing back over a word doesn't ask again.
const cache = new Map<string, QuickHit[]>();

/** The details line: "TV · 2008 · 13 ep · ★ 8.0 · Finished" (chapters for manga). */
function meta(h: QuickHit) {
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
  const [hits, setHits] = useState<QuickHit[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
    if (term.length < 2) return setHits(null);
    const known = cache.get(key);
    if (known) return setHits(known);
    // Wait for a pause in typing before asking.
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      fetch(`/api/search?${new URLSearchParams({ q: term, type })}`, { signal: ctrl.signal })
        .then(async (r) => {
          const d = (await r.json()) as { results?: QuickHit[] };
          // A failed search (e.g. AniList busy) isn't "nothing found", and isn't remembered.
          if (!r.ok) return (setFailed(true), setHits([]));
          cache.set(key, d.results ?? []);
          setHits(d.results ?? []);
        })
        .catch((e: Error) => e.name !== "AbortError" && (setFailed(true), setHits([])));
    }, 250);
    return () => (clearTimeout(t), ctrl.abort());
  }, [term, type, key]);

  if (term.length < 2 || !hits) return null;

  return (
    // Pressing a result mustn't move focus off the search box first: the list only shows while
    // the box has focus, and on phones it would vanish before the tap reaches the link.
    <div className="ssug" role="listbox" onMouseDown={(e) => e.preventDefault()}>
      {hits.length === 0 ? (
        <p className="ssug__empty">
          {failed ? "Search isn't available right now. Try again in a moment." : `No ${type} called “${q.trim()}”.`}
        </p>
      ) : null}
      {hits.map((h) => (
        <Link key={h.id} href={h.type === "MANGA" ? `/manga/${h.id}` : `/anime/${h.id}`} className="ssug__item" role="option" onClick={onPick}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {h.cover ? <img src={h.cover} alt="" loading="lazy" decoding="async" /> : <span className="ssug__cover" />}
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
