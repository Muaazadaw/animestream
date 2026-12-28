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

/** A name for telling titles apart: a novel often has the same name as its comic, and both should be listed. */
export const nameKey = (name: string, novel: boolean) => (novel ? "novel:" : "") + norm(name);

/**
 * Whether a title is what was searched for: sites answer any search with loosely related titles ("The Balls of the
 * Elves" for "The Discarded Former Knight…"). Its shown name has to carry most of the words, another name nearly all.
 */
export function matchesSearch(q: string, title: string, others: (string | null | undefined)[] = []): boolean {
  const words = norm(q).split(" ").filter((w) => w.length > 1);
  if (words.length < 2) return true;
  const share = (name: string) => words.filter((w) => norm(name).includes(w)).length / words.length;
  return share(title) >= 0.6 || others.some((n) => n && share(n) >= 0.8);
}

/** The English name to show: the title's main name when that is English, else the official one, else the first. */
export function englishName(titles: { title?: string; language?: string; traits?: string[]; is_primary?: boolean }[] | null | undefined, main?: string | null): string | null {
  const english = (titles ?? []).filter((t) => t.language === "en" && t.title);
  const same = main ? english.find((t) => norm(t.title!) === norm(main)) : undefined;
  return (same ?? english.find((t) => t.traits?.includes("official")) ?? english.find((t) => t.is_primary) ?? english[0])?.title ?? null;
}
