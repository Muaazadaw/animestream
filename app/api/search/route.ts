import { NextResponse } from "next/server";
import { quickSearch } from "@/lib/anilist";
import { suggestExternal } from "@/lib/manga/external";
import { withTimeout } from "@/lib/timeout";

// GET /api/search?q=<text>[&type=anime|manga] → { results } (the search box's dropdown)
// GET /api/search?q=<text>&other=1 → { results }: manga from outside AniList, for the same list
//
// The search box asks AniList from the browser first; this is its fallback, and the answer
// also warms the server cache. AniList allows the proxy only 30 requests a minute, so a busy
// proxy must fail quickly rather than keep the box waiting: a few seconds at most.

/** While AniList is busy, don't make every following request wait through the same retries. */
let busyUntil = 0;

export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const q = (params.get("q") ?? "").trim().slice(0, 100);
  const type = params.get("type") === "manga" ? "MANGA" : params.get("type") === "anime" ? "ANIME" : undefined;
  if (q.length < 2) return NextResponse.json({ results: [] });
  if (params.get("other")) {
    const results = await withTimeout(suggestExternal(q), 8_000, "other sources").catch(() => null);
    return NextResponse.json({ results: results ?? [] }, { status: results ? 200 : 503, headers: { "Cache-Control": results?.length ? "public, max-age=600" : "no-store" } });
  }
  if (Date.now() < busyUntil) {
    return NextResponse.json({ results: [], busy: true }, { status: 503, headers: { "Retry-After": "5" } });
  }
  try {
    return NextResponse.json(
      { results: await withTimeout(quickSearch(q, type), 6_500, "search") },
      { headers: { "Cache-Control": "public, s-maxage=86400, stale-while-revalidate=604800" } },
    );
  } catch (e) {
    console.error("[api/search]", e);
    busyUntil = Date.now() + 5_000;
    return NextResponse.json(
      { results: [], busy: true },
      { status: 503, headers: { "Retry-After": "5", "Cache-Control": "no-store" } },
    );
  }
}
