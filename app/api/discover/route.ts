import { NextResponse } from "next/server";
import { forYouDeck, moodDeck } from "@/lib/discover";

// POST /api/discover { mode: "foryou" | "mood", mood?, seeds: [{ id, weight }], exclude: number[] } → DiscoverDeck
// "For You" falls back to a random mood when there's nothing liked yet to recommend from.
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as {
    mode?: string;
    mood?: string;
    seeds?: { id: number; weight: number }[];
    exclude?: number[];
  };
  const seeds = (body.seeds ?? [])
    .filter((s) => Number.isInteger(s.id) && s.weight > 0)
    .slice(0, 25);
  const exclude = new Set([
    ...(body.exclude ?? []).filter(Number.isInteger),
    ...seeds.map((s) => s.id),
  ]);
  try {
    const deck =
      (body.mode === "foryou" ? await forYouDeck(seeds, exclude) : null) ??
      (await moodDeck(body.mood ?? null, exclude));
    return NextResponse.json(deck);
  } catch (e) {
    console.error("[api/discover]", e);
    return NextResponse.json(
      { error: "Couldn't load Discover right now." },
      { status: 502 },
    );
  }
}
