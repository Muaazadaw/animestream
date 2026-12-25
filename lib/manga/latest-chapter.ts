"use client";

// The newest chapter the sources have for a manga, looked up one title at a time and remembered for a day in
// this browser ("as:mlatest", id → [chapter, when]), the same cache the library page fills.

const KEY = "as:mlatest";
const FRESH_MS = 86_400_000;

type Cache = Record<string, [number, number]>;

function load(): Cache {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}");
  } catch {
    return {};
  }
}

/** What is already known (looked up in the last day) for these titles. */
export function knownLatest(ids: number[]): Record<number, number> {
  const cache = load();
  return Object.fromEntries(ids.filter((id) => cache[id] && Date.now() - cache[id][1] < FRESH_MS).map((id) => [id, cache[id][0]]));
}

/** Looks up the titles not known yet, one after another (each call asks every source), reporting each answer as it comes. */
export async function fetchLatest(ids: number[], onEach: (id: number, chapter: number) => void, stopped: () => boolean) {
  const known = knownLatest(ids);
  for (const id of ids) {
    if (stopped()) return;
    if (known[id]) continue;
    try {
      const res = await fetch(`/api/manga/chapters?id=${id}&newest=1`);
      const { sources } = (await res.json()) as { sources?: Record<string, { number: string }[]> };
      const top = Math.max(0, ...Object.values(sources ?? {}).flat().map((c) => Math.floor(parseFloat(c.number)) || 0));
      if (!top || stopped()) continue;
      const cache = load();
      cache[id] = [top, Date.now()];
      try {
        localStorage.setItem(KEY, JSON.stringify(cache));
      } catch {
        /* storage unavailable */
      }
      onEach(id, top);
    } catch {
      /* no notification for this one */
    }
  }
}
