// Chapter names, tidied and read out of Wikipedia's chapter lists. No imports, so tests/ can load it.

/** Chapter names by chapter number ("12", "12.5"). */
export type ChapterNames = Record<string, string>;

/** The number as ChapterNames has it ("012" → "12"). */
export const nameKey = (number: string | number) => String(parseFloat(String(number)));

/**
 * A chapter's name without the number a site put in front of it, or null when nothing else is left
 * ("Chapter 245: The Battle" → "The Battle"; "Chapter 5" and "Group 2 Chapter 5" → null).
 */
export function cleanName(name: string | null | undefined): string | null {
  const t = (name ?? "")
    .replace(/^\s*(?:(?:vol(?:ume)?|group|season|s)\.?\s*\d+\s*)?(?:chapter|chap|ch|episode|ep)\b\.?\s*\d+(?:\.\d+)?\s*[:.–—-]*\s*/i, "")
    .replace(/\s+/g, " ")
    .trim();
  return /[^\d.\s"“”]/.test(t) ? t : null;
}

/** The parts of a template from `from` (just after its "{{"), split at its own bars only, and where it ends. */
function parts(s: string, from: number): { list: string[]; end: number } {
  const list: string[] = [];
  let depth = 0;
  let start = from;
  let i = from;
  for (; i < s.length; i++) {
    const two = s.slice(i, i + 2);
    if (two === "{{" || two === "[[") {
      depth++;
      i++;
    } else if (two === "}}" || two === "]]") {
      if (depth === 0) break;
      depth--;
      i++;
    } else if (s[i] === "|" && depth === 0) {
      list.push(s.slice(start, i));
      start = i + 1;
    }
  }
  list.push(s.slice(start, i));
  return { list, end: i + 2 };
}

/** One list entry as plain text: `{{nihongo|"Akemi"|朱実|Akemi}}` → `Akemi`. */
function entryName(raw: string): string | null {
  let t = raw.trim();
  const open = t.match(/^"?\{\{\s*(?:nihongo[\w-]*|korean|nowrap|lang\|en)\s*\|/i);
  if (open) t = parts(t, open[0].length).list[0];
  t = t
    .replace(/\{\{[^{}]*\}\}/g, "")
    .replace(/\[\[(?:[^|\]]*\|)?([^\]]*)\]\]/g, "$1")
    .replace(/<[^>]*>/g, " ")
    .replace(/'{2,}/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .trim();
  // `"Name" (kanji, romaji)`: only what's inside the quotes.
  // Not when they are two quoted words of the name itself: `"Now" and "Again"`.
  const inside = t.match(/^["“](.+?)["”](?=\s*(?:\(|$))/)?.[1];
  if (inside && !/^[^"“”]*["”]\s.*["“]/.test(inside)) t = inside;
  if ((t.match(/"/g)?.length ?? 0) % 2) t = t.replace(/^"|"$/, "").trim(); // a quote that was never opened or closed
  // Name (宮村, Miyamura) → Name
  t = t.replace(/\s*\([^()]*[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af][^()]*\)\s*$/, "");
  return /[{}|[\]]/.test(t) || t.length > 150 ? null : cleanName(t);
}

/**
 * The English chapter names in a Wikipedia page with chapter lists, by number. Only entries whose number is
 * certain count: numbered lists, and bullets that say it ("* 006. …", "* Chapter 7: …"). Reading stops
 * where the numbers begin again at 1, which is a sequel or spin-off on the same page (also when the
 * series itself only has ranges, "* Chapters 1–8", and just the spin-off has names).
 */
export function wikiNames(wikitext: string): ChapterNames {
  const s = wikitext.replace(/<!--[\s\S]*?-->/g, "").replace(/<ref\b[^>]*\/>|<ref\b[^>]*>[\s\S]*?<\/ref>/gi, "");
  const names: ChapterNames = {};
  const first = s.search(/\|\s*ChapterList/i);
  if (first < 0) return names;

  const item =
    /\{\{\s*(?:numbered list|ordered list|#invoke:\s*list\s*\|\s*ordered)\s*\||\|\s*ChapterList\w*\s*=|^[ \t]*#[ \t]*(?:<li value="?(\d+)"?>[ \t]*)?(?=[{"“])|^[ \t]*\*+[ \t]*(?:([a-z]+)[.:]?[ \t]*)?#?(\d+(?:\.\d+)?)[ \t]*[.:)–—-][ \t]*(?=\S)/gim;
  item.lastIndex = first;
  let hash = 0; // the last "#" entry's number: Wikipedia counts those itself, from 1 in every list
  let begun = false;
  const again = (n: number) => n === 1 && (begun || !(begun = true));
  const add = (n: number, raw: string) => {
    const name = entryName(raw);
    if (name) names[nameKey(n)] ??= name;
  };
  for (let m = item.exec(s); m; m = item.exec(s)) {
    if (/^\|/.test(m[0])) {
      hash = 0;
      continue;
    }
    const line = s.slice(item.lastIndex, (s.indexOf("\n", item.lastIndex) + 1 || s.length + 1) - 1);
    if (m[0].startsWith("{{")) {
      const { list, end } = parts(s, item.lastIndex);
      const start = Number(list.find((p) => /^\s*start\s*=/.test(p))?.split("=")[1] ?? 1) || 1;
      if (again(start)) break;
      list.filter((p) => p.trim() && !/^\s*[\w-]+\s*=/.test(p)).forEach((p, i) => add(start + i, p));
      item.lastIndex = Math.max(end, item.lastIndex);
    } else if (m[3]) {
      if (/^(extra|special|bonus|side|omake|prologue|epilogue|vol|volume|part|season)$/i.test(m[2] ?? "")) continue;
      const n = parseFloat(m[3]);
      if (again(n)) break;
      add(n, line);
    } else {
      hash = Number(m[1] ?? hash + 1);
      if (again(hash)) break;
      add(hash, line);
    }
  }
  return names;
}

/**
 * Every source's chapters with a name wherever one is known: the chapter's own, else the one in `known`, else the one
 * another source has. Half chapters only keep their own: they are numbered differently from site to site.
 * Atsumaru's names stay on its own chapters: its lists cost paid traffic, so nothing may come to depend on them.
 */
export function fillNames<C extends { number: string; title: string | null }, S extends string>(
  sources: Partial<Record<S, C[]>>,
  known: ChapterNames = {},
): Partial<Record<S, C[]>> {
  const lists = Object.entries(sources) as [S, C[]][];
  const spare: ChapterNames = {};
  for (const [id, list] of lists) {
    if (id === "atsumaru") continue;
    for (const c of list) {
      const name = cleanName(c.title);
      if (name) spare[nameKey(c.number)] ??= name;
    }
  }
  const lent = (n: string) => (Number.isInteger(parseFloat(n)) ? (known[nameKey(n)] ?? spare[nameKey(n)] ?? null) : null);
  const out: Partial<Record<S, C[]>> = {};
  for (const [id, list] of lists) {
    out[id] = list.map((c) => ({ ...c, title: cleanName(c.title) ?? lent(c.number) }));
  }
  return out;
}
