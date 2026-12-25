import { NextResponse } from "next/server";
import { externalChapters, discoverChapters, isExternalKey } from "@/lib/manga/discover";

// GET /api/manga/chapters?id=<anilistId | key of a title not on AniList>[&full=1 | &newest=1]
//   → { sources, partial? } (each source's readable English chapters, oldest first; sources without
//     any are left out). The browser merges them (see mergeChapters), so the reader's preferred
//     source can go first.
//
// The first answer comes back as soon as the quick sources are in (about a second) and is marked
// `partial` when a slower one is still loading; `full=1` asks again for the complete list, which
// by then is nearly free because every source that answered was cached. `newest=1` is for looking up
// many titles' newest chapter. See lib/manga/discover.ts.
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const raw = params.get("id") ?? "";
  const full = params.get("full") === "1";

  if (isExternalKey(raw)) return json({ sources: await externalChapters(raw) });
  const id = Number(raw);
  if (!Number.isInteger(id) || id < 1) return NextResponse.json({ error: "Invalid id" }, { status: 400 });

  const page = await discoverChapters(id, full, params.get("newest") === "1");
  if (!page) return NextResponse.json({ error: "Manga not found" }, { status: 404 });
  return json(page);
}

function json(body: { sources: object; partial?: boolean }) {
  const any = Object.keys(body.sources).length > 0;
  return NextResponse.json(body, {
    // Don't let a browser or CDN keep an empty or unfinished answer: both are usually a temporary
    // scrape failure or a source that is still being read.
    headers: { "Cache-Control": any && !body.partial ? "public, s-maxage=300, stale-while-revalidate=1800" : "no-store" },
  });
}
