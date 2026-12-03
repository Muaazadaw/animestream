import { NextResponse } from "next/server";
import { getManga } from "@/lib/anilist";
import { findMangaDexId, getChapters, getChapterTitles, type Chapter } from "@/lib/manga/mangadex";
import { getChapters as getAsuraChapters } from "@/lib/manga/asura";
import { getChapters as getAtsumaruChapters, getNovelChapters as getAtsumaruNovelChapters } from "@/lib/manga/atsumaru";
import { getChapters as getMangaBuddyChapters } from "@/lib/manga/mangabuddy";
import { getChapters as getMangaDotChapters } from "@/lib/manga/mangadot";
import { getChapters as getMangaFireChapters } from "@/lib/manga/mangafire";
import { getChapters as getMangaKatanaChapters } from "@/lib/manga/mangakatana";
import { getChapters as getMangaPillChapters } from "@/lib/manga/mangapill";
import { getExternalChapters, isExternalKey } from "@/lib/manga/external";
import type { SourceChapters } from "@/lib/manga/sources";
import { hasRedis, redisClient } from "@/lib/redis";

// A scraped source that fails or is blocked just adds no chapters.
const scraped = (name: string, p: Promise<Chapter[]>) =>
  p.catch((e) => (console.error(`[api/manga/chapters] ${name}`, e), [] as Chapter[]));

// Six sources are scraped per request, so remember the merged answer for a while.
// Episode/chapter lists change at most a few times an hour.
const CACHE_SECONDS = 600;

type Payload = { sources: SourceChapters };

async function remember(key: string, value: Payload): Promise<Payload> {
  // Don't remember an empty answer: it's usually a temporary scrape failure.
  if (hasRedis() && Object.keys(value.sources).length > 0) {
    await redisClient()
      .set(key, value, { ex: CACHE_SECONDS })
      .catch(() => {});
  }
  return value;
}

const ok = (value: Payload) =>
  NextResponse.json(value, { headers: { "Cache-Control": "public, s-maxage=300, stale-while-revalidate=1800" } });

// GET /api/manga/chapters?id=<anilistId | key of a title not on AniList> → { sources } (each source's readable English chapters,
// oldest first; sources without any are left out). The browser merges them (see mergeChapters),
// so the reader's preferred source can go first.
// Chapters without a name get the one MangaDex lists for that number, if any.
export async function GET(req: Request) {
  const raw = new URL(req.url).searchParams.get("id") ?? "";
  const cacheKey = `manga:chapters:${raw}`;
  if (hasRedis()) {
    const hit = await redisClient()
      .get<Payload>(cacheKey)
      .catch(() => null);
    if (hit) return ok(hit);
  }

  // A title that isn't on AniList: its one source's chapters (see lib/manga/external).
  if (isExternalKey(raw)) {
    const sources = await getExternalChapters(raw).catch((e) => (console.error("[api/manga/chapters]", raw, e), {}));
    return ok(await remember(cacheKey, { sources }));
  }
  const id = Number(raw);
  if (!Number.isInteger(id) || id < 1) return NextResponse.json({ error: "Invalid id" }, { status: 400 });

  const m = await getManga(id).catch(() => null);
  if (!m) return NextResponse.json({ error: "Manga not found" }, { status: 404 });

  // Novels: only Atsumaru's text chapters (the comic sites carry the manga adaptation, which a
  // title match would otherwise put on the novel's page).
  if (m.format === "NOVEL") {
    const atsumaru = await scraped("atsumaru novel", getAtsumaruNovelChapters(m.title, m.startDate?.year ?? null));
    return ok(await remember(cacheKey, { sources: atsumaru.length ? { atsumaru } : {} }));
  }

  try {
    const mdId = await findMangaDexId(m.id, m.title);
    const [mangadex, asura, mangakatana, mangapill, mangabuddy, atsumaru, mangadot, mangafire, titles] = await Promise.all([
      mdId ? getChapters(mdId) : [],
      scraped("asura", getAsuraChapters(m.title)),
      scraped("mangakatana", getMangaKatanaChapters(m.title)),
      scraped("mangapill", getMangaPillChapters(m.title)),
      scraped("mangabuddy", getMangaBuddyChapters(m.title)),
      scraped("atsumaru", getAtsumaruChapters(m.title, m.startDate?.year ?? null)),
      scraped("mangadot", getMangaDotChapters(m.title)),
      scraped("mangafire", getMangaFireChapters(m.title)),
      mdId ? getChapterTitles(mdId).catch(() => new Map<string, string>()) : new Map<string, string>(),
    ]);
    const sources: SourceChapters = {};
    for (const [key, list] of Object.entries({ mangadex, asura, mangakatana, mangapill, mangabuddy, atsumaru, mangadot, mangafire }) as [keyof SourceChapters, Chapter[]][]) {
      if (list.length) sources[key] = list.map((c) => (c.title ? c : { ...c, title: titles.get(String(parseFloat(c.number))) ?? null }));
    }
    return ok(await remember(cacheKey, { sources }));
  } catch (e) {
    console.error("[api/manga/chapters]", e);
    return NextResponse.json({ error: "Couldn't load chapters" }, { status: 502 });
  }
}
