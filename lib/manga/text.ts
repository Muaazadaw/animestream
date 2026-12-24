// Text helpers shared by the scraped manga sources.

/** Unescapes the few HTML entities the sites use in titles. */
export const decode = (s: string) =>
  s.replace(/&#0?39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();

/**
 * The search result that is the wanted title: by its main name first, by its other names only if none is. Sites give a
 * series the names of related ones too, and the first result with a matching one was sometimes the wrong series.
 */
export function pickByName<T>(items: T[], wanted: Set<string>, main: (t: T) => string, others: (t: T) => (string | null | undefined)[]): T | undefined {
  return items.find((t) => wanted.has(norm(main(t)))) ?? items.find((t) => others(t).some((n) => n && wanted.has(norm(n))));
}

/** A title reduced for comparison: lowercase letters and digits, single spaces. */
export const norm = (s: string) =>
  s.normalize("NFKC").toLowerCase().replace(/[’']/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
