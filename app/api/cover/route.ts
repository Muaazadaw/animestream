import { NextResponse } from "next/server";
import { relayed } from "@/lib/relay";

// GET /api/cover?u=<AniList or TMDB image URL> → the image, fetched by this server.
// Covers, banners and logos load straight from AniList's and TMDB's image servers. When a
// browser can't reach one (a flaky connection, a blocking extension, a network that filters
// them), components/ImageRescue asks for the same picture through here instead. Only those two
// image paths are accepted, so this can't be pointed at anything else.

const TYPES: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", svg: "image/svg+xml" };

function allowed(url: URL): boolean {
  if (url.protocol !== "https:") return false;
  if (url.hostname === "s4.anilist.co") return url.pathname.startsWith("/file/anilistcdn/");
  if (url.hostname === "image.tmdb.org") return url.pathname.startsWith("/t/p/");
  return false;
}

export async function GET(req: Request) {
  let url: URL;
  try {
    url = new URL(new URL(req.url).searchParams.get("u") ?? "");
  } catch {
    return NextResponse.json({ error: "Bad address" }, { status: 400 });
  }
  if (!allowed(url)) return NextResponse.json({ error: "Not an AniList or TMDB image" }, { status: 400 });

  // AniList's image server answers 403 to Cloudflare Workers, so it goes through the relay (TMDB doesn't need it).
  const res =
    url.hostname === "s4.anilist.co"
      ? await relayed(url.href, "", 15_000)
      : await fetch(url, { headers: { Accept: "image/*" }, signal: AbortSignal.timeout(10_000) }).catch(() => null);
  if (!res?.ok || !res.body) return NextResponse.json({ error: "Couldn't load this image" }, { status: 502 });

  const ext = url.pathname.split(".").pop()?.toLowerCase() ?? "";
  return new Response(res.body, {
    headers: {
      "Content-Type": res.headers.get("content-type")?.startsWith("image/") ? res.headers.get("content-type")! : (TYPES[ext] ?? "image/jpeg"),
      // Each URL is one fixed picture, so it can be kept a long time.
      "Cache-Control": "public, max-age=86400, s-maxage=2592000, immutable",
    },
  });
}
