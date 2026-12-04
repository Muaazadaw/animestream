import { NextResponse } from "next/server";
import { hlsLink, subsLink } from "@/lib/hls-link";
import { animeRef, findProvider, tracked, withTimeout } from "@/lib/sources";
import type { Stream } from "@/lib/sources/types";

/** A server that hasn't found the stream by now is treated as down; the watch page moves on. */
const STREAM_TIMEOUT_MS = 15_000;

/**
 * Each HLS source with a `best` link: the same stream with its master playlist cut to the
 * highest quality, for the strm.cx player, which otherwise starts low (its "Always HD" setting
 * lives in its own storage). Links already on the HLS route just gain the option; others go
 * through it for the master playlist only.
 */
async function withBest(stream: Stream): Promise<Stream> {
  const sources = await Promise.all(
    stream.sources.map(async (s) => {
      if (s.type !== "hls") return s;
      if (s.url.startsWith("/api/hls?")) return { ...s, best: `${s.url}&best=1` };
      if (!/^https:\/\//.test(s.url)) return s;
      return { ...s, best: await hlsLink(s.url, "", { best: true, direct: true }) };
    }),
  ).catch(() => stream.sources);
  // Subtitles through the subtitle route, which drops ASS drawing commands left in as text.
  const subtitles = await Promise.all(
    (stream.subtitles ?? []).map(async (t) => (/^https:\/\//.test(t.url) ? { ...t, url: await subsLink(t.url) } : t)),
  ).catch(() => stream.subtitles);
  return { ...stream, sources, ...(subtitles ? { subtitles } : {}) };
}

// GET /api/stream?id=<anilistId>&ep=<number>&source=<providerId>&audio=<sub|dub>
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const id = Number(searchParams.get("id"));
  const ep = Number(searchParams.get("ep"));
  const source = searchParams.get("source") ?? "";
  const audio = searchParams.get("audio") === "dub" ? "dub" : "sub";

  if (!Number.isInteger(id) || !Number.isInteger(ep) || ep < 1) {
    return NextResponse.json({ error: "Invalid id or episode" }, { status: 400 });
  }
  const provider = findProvider(source);
  if (!provider) return NextResponse.json({ error: "Unknown source" }, { status: 404 });
  if (!(provider.audio ?? ["sub"]).includes(audio)) {
    return NextResponse.json({ error: `No ${audio} on this server` }, { status: 404 });
  }

  try {
    const anime = await animeRef(id);
    if (!anime) return NextResponse.json({ error: "Anime not found" }, { status: 404 });
    const stream = await withTimeout(tracked(provider.id, provider.getStream(anime, ep, audio)), STREAM_TIMEOUT_MS, source);
    if (!stream) return NextResponse.json({ error: "Episode not available on this server" }, { status: 404 });
    return NextResponse.json(await withBest(stream));
  } catch (e) {
    console.error(`[api/stream] ${source} failed`, String(e).slice(0, 200));
    const slow = String(e).includes("timed out");
    return NextResponse.json(
      { error: slow ? "This server took too long to answer" : "Could not load stream" },
      { status: slow ? 504 : 502 },
    );
  }
}
