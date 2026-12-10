import { NextResponse } from "next/server";
import { searchAnime, type MediaCard } from "@/lib/anilist";
import { browseExternal, type ExternalHit } from "@/lib/manga/external";
import { norm } from "@/lib/manga/text";
import { browseOf, externalEnabled, requestParams, type Sp } from "@/lib/search-params";
import { withTimeout } from "@/lib/timeout";

// GET /api/search/more?<the search's filters>&page=<n> → { media, hits, hasNext }
// The next page of a media search, for the search page's endless scroll: AniList's results, plus (manga)
// MangaBaka's and the other sites' titles that go with them.

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const sp: Sp = Object.fromEntries(new URL(req.url).searchParams);
  const page = Math.min(200, Math.max(2, Number(sp.page) || 2));
  if (sp.type !== "anime" && sp.type !== "manga") sp.type = "anime";

  let media: MediaCard[] = [];
  let hasNext = false;
  try {
    const found = await withTimeout(searchAnime(requestParams(sp, page)), 12_000, "search more");
    media = found.media;
    hasNext = found.pageInfo.hasNextPage;
  } catch {
    // AniList busy: say so, the page asks again.
    return NextResponse.json({ busy: true }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }

  let hits: ExternalHit[] = [];
  if (externalEnabled(sp)) {
    const names = new Set(media.flatMap((m) => [m.title.english, m.title.romaji, m.title.native]).filter((t): t is string => !!t).map(norm));
    const ext = await browseExternal(browseOf(sp, page), names).catch(() => null);
    if (ext) {
      hits = ext.hits;
      hasNext = hasNext || ext.hasNext;
    }
  }
  return NextResponse.json({ media, hits, hasNext }, { headers: { "Cache-Control": "private, max-age=120" } });
}
