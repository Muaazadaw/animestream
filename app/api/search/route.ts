import { NextResponse } from "next/server";
import { quickSearch } from "@/lib/anilist";

// GET /api/search?q=<text>[&type=anime|manga] → { results } (the search box's dropdown)
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const q = (params.get("q") ?? "").trim().slice(0, 100);
  const type = params.get("type") === "manga" ? "MANGA" : params.get("type") === "anime" ? "ANIME" : undefined;
  if (q.length < 2) return NextResponse.json({ results: [] });
  try {
    return NextResponse.json(
      { results: await quickSearch(q, type) },
      { headers: { "Cache-Control": "public, s-maxage=86400, stale-while-revalidate=604800" } },
    );
  } catch (e) {
    console.error("[api/search]", e);
    return NextResponse.json({ results: [] }, { status: 502 });
  }
}
