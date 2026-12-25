// Official English chapter names from Wikipedia's chapter lists (https://www.mediawiki.org/wiki/API). Server only.

import type { MediaTitle } from "../anilist";
import { wikiNames, type ChapterNames } from "./names";
import { norm } from "./text";

const API = "https://en.wikipedia.org/w/api.php";
const CONTENT = { action: "query", format: "json", formatversion: "2", prop: "revisions", rvprop: "content", rvslots: "main" };

type Page = { title: string; missing?: boolean; invalid?: boolean; revisions?: { slots?: { main?: { content?: string } } }[] };
const textOf = (p: Page) => p.revisions?.[0]?.slots?.main?.content ?? "";

/** The pages a query answers with, following its "there is more" a few times. Throws when Wikipedia doesn't answer. */
async function query(params: Record<string, string>): Promise<Page[]> {
  const pages = new Map<string, Page>();
  let more: Record<string, string> | undefined = {};
  for (let i = 0; more && i < 5; i++) {
    const res = await fetch(`${API}?${new URLSearchParams({ ...CONTENT, ...params, ...more })}`, {
      headers: { "User-Agent": "chapter-names/1.0", Accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Wikipedia answered ${res.status}`);
    const data = (await res.json()) as { query?: { pages?: Page[] }; continue?: Record<string, string> };
    for (const p of data.query?.pages ?? []) if (!pages.has(p.title) || textOf(p)) pages.set(p.title, p);
    more = data.continue;
  }
  return [...pages.values()];
}

const bare = (title: string) => title.replace(/\s*\([^)]*\)$/, "");
const key = (s: string) => norm(s.replace(/×/g, "x"));

/**
 * True when a page is this manga's own article. "Tokyo Ghoul:re" is sent on to "Tokyo Ghoul", whose names would be
 * wrong for it, while "Frieren: Beyond Journey's End" is rightly sent on to "Frieren": the first words in
 * bold are the full name of what an article is about.
 */
function isArticleOf(page: Page, wanted: Set<string>): boolean {
  const text = textOf(page);
  if (!/\{\{\s*Infobox animanga/i.test(text)) return false;
  const bold = text.match(/'''(?:'')?([^'\n](?:[^'\n]|'(?!''))*)'''/)?.[1] ?? "";
  return wanted.has(key(bare(page.title))) || wanted.has(key(bold.replace(/\{\{[^{}|]*\|([^{}|]*)[^{}]*\}\}/g, "$1")));
}

/** The names Wikipedia has for a manga's chapters, by number; empty when it lists none. Throws when it doesn't answer. */
export async function chapterNames(title: MediaTitle): Promise<ChapterNames> {
  const names = [...new Set([title.english, title.romaji].map((t) => (t ?? "").replace(/[[\]{}|<>#_]/g, "").trim()).filter(Boolean))];
  if (!names.length) return {};
  const wanted = new Set(names.map(key));
  const found = await query({ redirects: "1", titles: names.flatMap((n) => [`${n} (manga)`, n]).join("|") });
  const article = found.find((p) => isArticleOf(p, wanted));
  if (!article) return {};

  // A long series has its lists on their own pages, in parts ("List of One Piece chapters (1–186)").
  const lists = await query({ generator: "allpages", gapprefix: `List of ${bare(article.title)} chapters`, gapfilterredir: "nonredirects", gaplimit: "20" });
  // Lists in the article itself: not when it also covers a novel, whose chapters are other ones.
  const novel = /\|\s*type\s*=\s*[^\n|]*novel/i.test(textOf(article));
  const pages = lists.length ? lists.sort((a, b) => a.title.localeCompare(b.title, "en", { numeric: true })) : novel ? [] : [article];
  return pages.reduce<ChapterNames>((all, p) => ({ ...wikiNames(textOf(p)), ...all }), {});
}
