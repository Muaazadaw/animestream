import { timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";
import { PICTURE_CRON_BATCH, warmHomePictures } from "@/lib/warm";

// POST /api/cover/warm — fetch a rotating batch of the home rows' artwork into this site's cache,
// so a visitor's /api/cover requests find it in Redis instead of waiting on AniList's image CDN.
// The Worker's 5-minute scheduled task (custom-worker.ts) calls this. Not for browsers: it needs
// the site secret in `x-cron-key`, which only the Worker itself has.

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
  const warmed = await warmHomePictures(PICTURE_CRON_BATCH).catch(() => 0);
  // Shows up in `wrangler tail`, so a scheduled run is visible without opening the site.
  console.log(`[cover/warm] warmed ${warmed} pictures in ${Date.now() - started} ms`);
  return NextResponse.json({ ok: true, warmed, ms: Date.now() - started });
}
