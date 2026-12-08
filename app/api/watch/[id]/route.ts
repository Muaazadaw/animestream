import { NextResponse } from "next/server";
import { getWatchData } from "@/lib/watch-data";

// GET /api/watch/<id> → everything the watch page needs (see lib/watch-data.ts).
// The page renders its shell at once and asks for this in the browser, so a slow
// source can never hold the whole page behind a spinner.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) {
    return NextResponse.json({ error: "Bad anime id." }, { status: 400 });
  }
  try {
    const data = await getWatchData(id);
    if (!data) return NextResponse.json({ error: "Not on AniList." }, { status: 404 });
    // Short private cache: coming back to the same episode in the next couple of
    // minutes paints immediately, but a freshly aired episode still appears. An empty
    // answer is not cached: the lists may still be arriving from a slow source.
    return NextResponse.json(data, {
      headers: {
        "Cache-Control":
          data.providers.length > 0 && !data.partial
            ? "private, max-age=60, stale-while-revalidate=120"
            : "no-store",
      },
    });
  } catch (e) {
    console.error("[watch] data failed", String(e).slice(0, 200));
    // AniList busy or unreachable: the page retries shortly instead of showing an error.
    return NextResponse.json({ busy: true }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
