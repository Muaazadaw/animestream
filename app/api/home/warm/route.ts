import { timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";
import { warmHome } from "@/lib/home";

// POST /api/home/warm — rebuild the home page's hero slides (with TMDB's backdrop and title logo)
// and the rest of its caches. The Worker's 10-minute scheduled task calls this on its own, so a
// slow manga refresh can never starve it: that is how the hero lost its logos while everything
// else kept working. Not for browsers: it needs the site secret in `x-cron-key`.

export const dynamic = "force-dynamic";

function allowed(given: string | null) {
  const secret = process.env.AUTH_SECRET;
  if (!secret || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(req: Request) {
  if (!allowed(req.headers.get("x-cron-key"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const started = Date.now();
  try {
    const { slides, withLogo } = await warmHome();
    // Shows up in `wrangler tail`, so a scheduled run is visible without opening the site.
    console.log(`[home/warm] ${withLogo}/${slides} slides with a title logo in ${Date.now() - started} ms`);
    return NextResponse.json({ ok: true, slides, withLogo, ms: Date.now() - started });
  } catch (e) {
    return NextResponse.json({ error: String(e).slice(0, 200), ms: Date.now() - started }, { status: 502 });
  }
}
