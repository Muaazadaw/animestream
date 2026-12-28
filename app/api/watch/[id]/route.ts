import { NextResponse } from "next/server";
import { getWatchData, getWatchServers } from "@/lib/watch-data";

// GET /api/watch/<id> → everything the watch page needs (see lib/watch-data.ts).
// The page renders its shell at once and asks for this in the browser, so a slow
// source can never hold the whole page behind a spinner.
//
// ?servers=1 → just the server lists, for the quiet second look once the player
// has started (a few kilobytes instead of the whole episode catalogue). &meta=1 adds the episode
// names and stills, for a page that was shown before they had arrived.

// Coming back to the same episode in the next couple of minutes paints immediately, but a
// freshly aired episode still appears. An answer that is still missing servers is not cached:
// it will be asked for again shortly.
const headers = (complete: boolean) => ({
  "Cache-Control": complete ? "private, max-age=60, stale-while-revalidate=120" : "no-store",
});

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) {
    return NextResponse.json({ error: "Bad anime id." }, { status: 400 });
  }
  const asked = new URL(req.url).searchParams;
  const serversOnly = asked.has("servers");

  try {
    if (serversOnly) {
      const data = await getWatchServers(id, asked.has("meta"));
      if (!data) return NextResponse.json({ error: "Not on AniList." }, { status: 404 });
      return NextResponse.json(data, { headers: headers(!data.partial) });
    }

    const data = await getWatchData(id);
    if (!data) return NextResponse.json({ error: "Not on AniList." }, { status: 404 });
    return NextResponse.json(data, { headers: headers(!data.partial && data.providers.length > 0) });
  } catch (e) {
    console.error("[watch] data failed", String(e).slice(0, 200));
    // AniList busy or unreachable: the page retries shortly instead of showing an error.
    return NextResponse.json({ busy: true }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
