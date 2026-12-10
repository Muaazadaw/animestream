import { NextResponse } from "next/server";
import { relayConfigured, relayed, homeRelayConfigured, homeRelayed } from "@/lib/relay";
import { isImageUrl as isAtsumaruImage, REFERER as ATSUMARU_REFERER } from "@/lib/manga/atsumaru";
import { isCoverUrl as isMangaBuddyCover, isImageUrl as isMangaBuddyImage, REFERER as MANGABUDDY_REFERER } from "@/lib/manga/mangabuddy";
import { isImageUrl as isMangaKatanaImage, isCoverUrl as isMangaKatanaCover } from "@/lib/manga/mangakatana";
import { isImageUrl as isMangaFireImage, REFERER as MANGAFIRE_REFERER } from "@/lib/manga/mangafire";
import { isImageUrl as isMangaPillImage, REFERER as MANGAPILL_REFERER } from "@/lib/manga/mangapill";

// GET /api/manga/image?u=<MangaKatana, MangaPill, MangaBuddy, MangaFire or Atsumaru image URL> → the image
// MangaKatana's image server answers one connection slowly and browsers open at most
// six to it, so a chapter crawls in. Through here the browser can ask for every page
// at once (HTTP/2), the server fetches them side by side, and the edge cache keeps
// them for the next reader. MangaPill's, MangaBuddy's, MangaFire's and Atsumaru's image
// servers refuse any Referer but their own, which only a server can send. Only those sites'
// image URLs are accepted.

const TYPES: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif" };

function refererFor(url: string): string | null {
  if (isMangaKatanaImage(url) || isMangaKatanaCover(url)) return "https://mangakatana.com/";
  if (isMangaPillImage(url)) return MANGAPILL_REFERER;
  if (isMangaBuddyImage(url) || isMangaBuddyCover(url)) return MANGABUDDY_REFERER;
  if (isAtsumaruImage(url)) return ATSUMARU_REFERER;
  if (isMangaFireImage(url)) return MANGAFIRE_REFERER;
  // Covers of MangaBuddy UK and WeebCentral, for the browser-side fallback (components/ImageRescue).
  try {
    const u = new URL(url);
    if (u.protocol === "https:" && /\.(?:webp|jpe?g|png)$/i.test(u.pathname)) {
      if (/(^|\.)sags2mobile\.com$/i.test(u.hostname)) return "https://mangabuddy1.co.uk/";
      if (/(^|\.)compsci88\.com$/i.test(u.hostname)) return "https://weebcentral.com/";
    }
  } catch {}
  return null;
}

export async function GET(req: Request) {
  const url = new URL(req.url).searchParams.get("u") ?? "";
  const referer = refererFor(url);
  if (!referer) return NextResponse.json({ error: "Not a manga page image" }, { status: 400 });

  let res = await fetch(url, {
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
      Referer: referer,
    },
    cache: "no-store",
  }).catch(() => null);
  // Atsumaru turns Cloudflare away: its pictures come through the relay on Render instead.
  // MangaFire's page CDN turns every datacenter away (Render included), so its pictures go
  // through the relay on the owner's own machine first; Render is only a last resort.
  const mangafire = isMangaFireImage(url);
  if (!res?.ok && mangafire && homeRelayConfigured()) {
    const directStatus = res?.status ?? 0;
    res = await homeRelayed(url, 30_000);
    if (!res.ok) console.error("[manga/image] home relay failed", { host: new URL(url).host, directStatus, status: res.status });
  }
  const renderReferer = mangafire ? MANGAFIRE_REFERER : isAtsumaruImage(url) ? ATSUMARU_REFERER : null;
  if (!res?.ok && renderReferer && relayConfigured()) {
    res = await relayed(url, renderReferer, 20_000);
    if (!res.ok) console.error("[manga/image] relay failed", { host: new URL(url).host, status: res.status });
  }
  if (!res?.ok || !res.body) return NextResponse.json({ error: "Couldn't load this image" }, { status: 502 });

  // MangaKatana labels everything application/octet-stream; go by the extension instead.
  const ext = new URL(url).pathname.split(".").pop()?.toLowerCase() ?? "";
  return new Response(res.body, {
    headers: {
      "Content-Type": TYPES[ext] ?? "image/jpeg",
      // Each URL is one fixed page image, so it can be kept a long time.
      "Cache-Control": "public, max-age=86400, s-maxage=2592000, immutable",
    },
  });
}
