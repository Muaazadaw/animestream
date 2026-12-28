import { NextResponse } from "next/server";
import { searchAnime, type MediaCard } from "@/lib/anilist";
import { browseExternal, type ExternalHit } from "@/lib/manga/external";
import { browseOf, externalEnabled, namesOf, requestParams, type Sp } from "@/lib/search-params";
import { withTimeout } from "@/lib/timeout";

// GET /api/search/more?<the search's filters>&page=<n> (AniList) or &ext=<n> (other sources, after AniList) → { media, hits, hasNext }
// The next page of a media search, for the search page's endless scroll: AniList's results, plus (manga)
// MangaBaka's and the other sites' titles that go with them.

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const sp: Sp = Object.fromEntries(new URL(req.url).searchParams);
  if (sp.type !== "anime" && sp.type !== "manga") sp.type = "anime";
  // ?ext=<n>: page n of the titles from outside AniList, which come after AniList's own results have run out,
  // so each sort reads in one order instead of two lists taking turns.
  const ext = Number(sp.ext) || 0;
  if (ext) {
    if (!externalEnabled(sp)) return NextResponse.json({ media: [], hits: [], hasNext: false });
    // AniList's first page is kept from when it was shown, so its titles can be left out of the sites' own.
    const shown = ext === 1 ? await withTimeout(searchAnime(requestParams(sp, 1)), 2_000, "search names").catch(() => null) : null;
    const found = await browseExternal(browseOf(sp, Math.min(200, ext)), namesOf(shown?.media ?? [])).catch(() => null);
    // Rated ones first. Some may already sit among AniList's results: the client leaves out what it has shown.
    const hits = [...(found?.hits ?? [])].sort((a, b) => +!a.score - +!b.score);
    return NextResponse.json({ media: [], hits, hasNext: !!found?.hasNext, ext: true }, { headers: { "Cache-Control": "private, max-age=120" } });
  }
  const page = Math.min(200, Math.max(2, Number(sp.page) || 2));
  try {
    const found = await withTimeout(searchAnime(requestParams(sp, page)), 12_000, "search more");
    // AniList done: the client goes on with ?ext=1 when other sources are part of this search.
    const hasNext = found.pageInfo.hasNextPage;
    // The rated titles of the same page of the other sources sit among AniList's (the client merges them).
    const other = externalEnabled(sp) ? await browseExternal(browseOf(sp, page), new Set()).catch(() => null) : null;
    return NextResponse.json(
      { media: found.media as MediaCard[], hits: (other?.hits ?? []).filter((h) => h.score) as ExternalHit[], hasNext: hasNext || externalEnabled(sp), anilistDone: !hasNext },
      { headers: { "Cache-Control": "private, max-age=120" } },
    );
  } catch {
    // AniList busy: say so, the page asks again.
    return NextResponse.json({ busy: true }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
