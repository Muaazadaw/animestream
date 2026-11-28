import { NextResponse } from "next/server";
import { getCharacterAppearances } from "@/lib/anilist";

// GET /api/character?id=<AniList character id> → { appearances } (anime and manga, most popular first)
export async function GET(req: Request) {
  const id = Number(new URL(req.url).searchParams.get("id"));
  if (!Number.isInteger(id) || id < 1) return NextResponse.json({ error: "Invalid id" }, { status: 400 });
  try {
    const appearances = await getCharacterAppearances(id);
    return NextResponse.json({ appearances }, { headers: { "Cache-Control": "public, s-maxage=86400, stale-while-revalidate=604800" } });
  } catch (e) {
    console.error("[api/character]", e);
    return NextResponse.json({ error: "Couldn't load this character" }, { status: 502 });
  }
}
