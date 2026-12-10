import { NextResponse } from "next/server";
import { getManga, type MediaTitle } from "@/lib/anilist";
import { findMangaDexId, getChapters, getChapterTitles, type Chapter } from "@/lib/manga/mangadex";
import { getChapters as getAsuraChapters } from "@/lib/manga/asura";
import { getChapters as getAtsumaruChapters, getNovelChapters as getAtsumaruNovelChapters } from "@/lib/manga/atsumaru";
import { getChapters as getMangaBuddyChapters } from "@/lib/manga/mangabuddy";
import { getChapters as getMangaBuddyUkChapters } from "@/lib/manga/mangabuddy1";
import { getChapters as getWeebCentralChapters } from "@/lib/manga/weebcentral";
import { getChapters as getMangaKatanaChapters } from "@/lib/manga/mangakatana";
import { getChapters as getMangaPillChapters } from "@/lib/manga/mangapill";
import { getChapters as getMangaFireChapters } from "@/lib/manga/mangafire";
import { getExternalChapters, isExternalKey } from "@/lib/manga/external";
import type { SourceChapters } from "@/lib/manga/sources";
import { cached } from "@/lib/cache";
import { withTimeout } from "@/lib/timeout";

/** How long the reply waits for one source; a slower one keeps loading in the background
 * (lib/cache.ts) and is included next time. */
const SOURCE_WAIT_MS = 8000;

/** A source's chapters, cached on their own: fresh for 10 minutes. A source that fails, is
 * blocked or is too slow just adds no chapters this time; an empty answer (often a passing block
 * or timeout) is only kept in this Worker's memory for 2 minutes, never shared through Redis. */
async function scraped(name: string, id: number | string, load: () => Promise<Chapter[]>): Promise<Chapter[]> {
  const job = cached(
    `manga:chapters:${name}:${id}`,
    { fresh: 600, keep: 3 * 86400, freshFor: (c) => (c.length ? 600 : 120), persist: (c) => c.length > 0 && JSON.stringify(c).length < 150_000 },
    load,
  );
  return withTimeout(job, SOURCE_WAIT_MS, name).catch((e) => {
    console.error(`[api/manga/chapters] ${name}`, String(e).slice(0, 200));
    return [] as Chapter[];
  });
}

type Payload = { sources: SourceChapters };

const ok = (value: Payload) =>
  NextResponse.json(value, {
    // Don't let a browser or CDN keep an empty answer: it's usually a temporary scrape failure.
    headers: { "Cache-Control": Object.keys(value.sources).length ? "public, s-maxage=300, stale-while-revalidate=1800" : "no-store" },
  });

// GET /api/manga/chapters?id=<anilistId | key of a title not on AniList> → { sources } (each source's readable English chapters,
// oldest first; sources without any are left out). The browser merges them (see mergeChapters),
// so the reader's preferred source can go first.
// Chapters without a name get the one MangaDex lists for that number, if any.
export async function GET(req: Request) {
  const raw = new URL(req.url).searchParams.get("id") ?? "";

  // A title that isn't on AniList: its one source's chapters (see lib/manga/external).
  if (isExternalKey(raw)) {
    const sources = await cached(`manga:chapters:external:${raw}`, { fresh: 600, keep: 3 * 86400, freshFor: (s) => (Object.keys(s).length ? 600 : 120) }, () =>
      getExternalChapters(raw).catch((e) => (console.error("[api/manga/chapters]", raw, e), {})),
    );
    return ok({ sources });
  }
  const id = Number(raw);
  if (!Number.isInteger(id) || id < 1) return NextResponse.json({ error: "Invalid id" }, { status: 400 });

  const m = await getManga(id).catch(() => null);
  if (!m) return NextResponse.json({ error: "Manga not found" }, { status: 404 });

  // Novels: only Atsumaru's text chapters (the comic sites carry the manga adaptation, which a
  // title match would otherwise put on the novel's page).
  if (m.format === "NOVEL") {
    const atsumaru = await scraped("atsumaru-novel", id, () => getAtsumaruNovelChapters(m.title, m.startDate?.year ?? null));
    return ok({ sources: atsumaru.length ? { atsumaru } : {} });
  }

  const mdId = await withTimeout(findMangaDexId(m.id, m.title), SOURCE_WAIT_MS, "mangadex id").catch(() => null);
  const [mangadex, asura, mangakatana, mangapill, mangabuddy, mangabuddy1, weebcentral, mangafire, atsumaru, titles] = await Promise.all([
    mdId ? scraped("mangadex", id, () => getChapters(mdId)) : [],
    scraped("asura", id, () => getAsuraChapters(m.title)),
    scraped("mangakatana", id, () => getMangaKatanaChapters(m.title)),
    scraped("mangapill", id, () => getMangaPillChapters(m.title)),
    scraped("mangabuddy", id, () => getMangaBuddyChapters(m.title)),
    scraped("mangabuddy1", id, () => getMangaBuddyUkChapters(m.title)),
    scraped("weebcentral", id, () => getWeebCentralChapters(m.title)),
    scraped("mangafire", id, () => getMangaFireChapters(m.title)),
    scraped("atsumaru", id, () => getAtsumaruChapters(m.title, m.startDate?.year ?? null)),
    mdId ? withTimeout(getChapterTitles(mdId), SOURCE_WAIT_MS, "mangadex titles").catch(() => new Map<string, string>()) : new Map<string, string>(),
  ]);
  const found: Record<string, Chapter[]> = { mangadex, asura, mangakatana, mangapill, mangabuddy, mangabuddy1, weebcentral, mangafire, atsumaru };

  // A source that comes back with nothing, or with far fewer chapters than the best one, usually just didn't
  // recognise the title (sites list a manga under another of its names). Ask it again under the manga's
  // other names (AniList's synonyms), so one site's short list doesn't leave a hundred-chapter hole.
  const loaders: Record<string, (t: MediaTitle) => Promise<Chapter[]>> = {
    asura: getAsuraChapters,
    mangakatana: getMangaKatanaChapters,
    mangapill: getMangaPillChapters,
    mangabuddy: getMangaBuddyChapters,
    mangabuddy1: getMangaBuddyUkChapters,
    weebcentral: getWeebCentralChapters,
    mangafire: getMangaFireChapters,
    atsumaru: (t) => getAtsumaruChapters(t, m.startDate?.year ?? null),
  };
  const alts = [...new Set((m.synonyms ?? []).map((n) => n.trim()).filter((n) => n.length >= 4))].slice(0, 3);
  const best = Math.max(0, ...Object.values(found).map((l) => l.length));
  if (alts.length && best >= 20) {
    await Promise.all(
      Object.keys(loaders)
        .filter((k) => found[k].length < best * 0.6)
        .map(async (k) => {
          for (const [i, name] of alts.entries()) {
            const t: MediaTitle = { english: name, romaji: name, native: null, userPreferred: name };
            const list = await scraped(`${k}:alt${i}`, id, () => loaders[k](t));
            if (list.length > found[k].length) {
              found[k] = list;
              if (list.length >= best * 0.6) break;
            }
          }
        }),
    );
  }

  const sources: SourceChapters = {};
  for (const [key, list] of Object.entries(found) as [keyof SourceChapters, Chapter[]][]) {
    if (list.length) sources[key] = list.map((c) => (c.title ? c : { ...c, title: titles.get(String(parseFloat(c.number))) ?? null }));
  }
  return ok({ sources });
}
