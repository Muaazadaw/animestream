import { timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";
import { warmHome } from "@/lib/home";
import { refreshMangaFeed } from "@/lib/manga/feed";

// POST /api/manga/refresh → rebuild the manga home's Latest Updates feed now, and warm the anime home's caches.
// The Worker's 15-minute scheduled task (custom-worker.ts) calls this, so new chapters on any
// source show up without anyone having to open the page first. Not for browsers: it needs the
// site secret in `x-cron-key`, which only the Worker itself has.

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
    const [feed] = await Promise.all([refreshMangaFeed(), warmHome().catch(() => null)]);
    return NextResponse.json({ ok: true, ms: Date.now() - started, fresh: feed.fresh.length, newest: feed.fresh[0]?.at ?? null });
  } catch (e) {
    return NextResponse.json({ error: String(e).slice(0, 200), ms: Date.now() - started }, { status: 502 });
  }
}
